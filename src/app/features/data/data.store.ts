import { atom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import {
	type DbConnection,
	type DbConnectionInfo,
	type DbError,
	type DbNode,
	type DbRisk,
	type DbServerInfo,
	type DbStage,
	type DbStep,
	type DbTableColumns,
} from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { openTab } from '../workspace/tabs.model.ts';
import {
	activePaneAtom,
	updatePaneAtom,
	workspaceAtom,
} from '../workspace/workspace.store.ts';
import { configAtom } from '../../store/config.store.ts';
import {
	branchId,
	GROUPED,
	groupId,
	groupOf,
	readBranch,
} from './branches.model.ts';
import { editsAtom } from './edit/edits.store.ts';
import { dbErrorOf } from './engines.ts';
import {
	chooseFilterAtom,
	forgetFiltersAtom,
	isSeenAtom,
} from './filters/filters.store.ts';
import {
	endRun,
	newRun,
	type Run,
	type TextPlace,
	withEvent,
} from './run.model.ts';
import { statementMs } from './times.model.ts';

export { branchId, readBranch } from './branches.model.ts';

/** The connections there are; nothing until they are read. */
export const connectionsAtom = atom<DbConnectionInfo[] | null>(null);

/** Why they could not be read; empty when they were. */
export const connectionsErrorAtom = atom('');

export const loadConnectionsAtom = atom(null, async (_get, set) => {
	try {
		set(connectionsAtom, await ipc().data.list());
		set(connectionsErrorAtom, '');
	} catch (error) {
		set(connectionsAtom, []);
		set(connectionsErrorAtom, dbErrorOf(error).message);
	}
});

/** What is known of the server of each connection that was opened. */
export const serversAtom = atom<Record<string, DbError | DbServerInfo>>({});

/** The form of a connection, while it is open: the one it changes, or a new one. */
export const connectionAskAtom = atom<{
	connection: DbConnection;
	/** The field to begin in, when something is wrong with it. */
	field?: string;
	isNew: boolean;
} | null>(null);

/** The connections that are being opened, with the last step each one took. */
export const openingAtom = atom<Record<string, DbStage | null>>({});

/** Leaves a connection that is being opened. */
export const stopOpeningAtom = atom(null, async (_get, _set, id: string) => {
	await ipc().data.stopOpening(id, 'tree');
});

/** The nodes of a branch by their kind and name, made once for each list. */
const byName = new WeakMap<readonly DbNode[], Map<string, DbNode>>();

/**
 * The node of a kind and a name among the ones of a branch, with no walk through them:
 * a schema may have thousands of tables, and each row on show asks for its own.
 *
 * @param nodes - what the branch has
 * @param step - the kind and the name looked for
 *
 * @returns the node, when it is there
 */
export const nodeIn = (
	nodes: readonly DbNode[] | undefined,
	step: DbStep | undefined,
): DbNode | undefined => {
	if (!nodes || !step) return undefined;

	let index = byName.get(nodes);

	if (!index) {
		index = new Map();
		// the first of a name is the one a walk would find
		for (const node of nodes.toReversed())
			index.set(`${node.kind}\n${node.name}`, node);
		byName.set(nodes, index);
	}

	return index.get(`${step.kind}\n${step.name}`);
};

/** What each branch has, once it was asked for. */
export const branchesAtom = atom<Record<string, DbNode[]>>({});

/** The branches that are open; remembered while the window is. */
export const openBranchesAtom = atom<readonly string[]>([]);

/**
 * What the names of a connection are kept by: each of its databases has its own.
 *
 * @param id - the connection
 * @param database - the database or the namespace, when one was chosen
 *
 * @returns the key of its names
 */
export const namesKey = (id: string, database = '') => `${id}\n${database}`;

const isNamesOf = (id: string) => (key: string) => key.startsWith(`${id}\n`);

/** The names that are not of a connection. */
const namesBut = (names: Record<string, DbTableColumns[]>, id: string) => {
	const isMine = isNamesOf(id);

	return Object.fromEntries(
		Object.entries(names).filter(([key]) => !isMine(key)),
	);
};

/**
 * The tables with their columns, to complete with, by connection and database
 * (`namesKey`).
 */
export const namesAtom = atom<Record<string, DbTableColumns[]>>({});

/** Counts what was forgotten: the tree keeps what it read, and begins again with it. */
export const treeRevisionAtom = atom(0);

/** Reads what is under a branch. A connection that is opened tells its server too. */
export const loadBranchAtom = atom(
	null,
	async (get, set, branch: string): Promise<DbNode[]> => {
		const { id, path } = readBranch(branch);

		try {
			if (path.length === 0) {
				set(openingAtom, { ...get(openingAtom), [id]: null });

				try {
					const server = await ipc().data.connect(id, (stage) => {
						// what is told late is of one that already ended
						if (id in get(openingAtom))
							set(openingAtom, {
								...get(openingAtom),
								[id]: stage,
							});
					});

					set(serversAtom, { ...get(serversAtom), [id]: server });
				} finally {
					const { [id]: _done, ...rest } = get(openingAtom);

					set(openingAtom, rest);
				}
			}

			const nodes = await ipc().data.children(id, path);
			const isNew = !(branch in get(branchesAtom));
			const connection = get(connectionsAtom)?.find(
				(one) => one.id === id,
			);
			const seen = connection
				? nodes.filter(({ kind, name }) =>
						get(isSeenAtom)(connection, [...path, { kind, name }]),
					)
				: nodes;
			const [only] = seen;

			set(branchesAtom, { ...get(branchesAtom), [branch]: nodes });
			// with one database or one schema there is nothing to choose: it opens as well
			if (
				isNew &&
				seen.length === 1 &&
				only?.hasChildren &&
				(only.kind === 'database' || only.kind === 'schema')
			)
				set(openBranchesAtom, [
					...get(openBranchesAtom),
					branchId(id, [
						...path,
						{ kind: only.kind, name: only.name },
					]),
				]);

			// what is looked for the most is at hand; the routines wait in their folder
			if (isNew && nodes.some(({ kind }) => kind === 'table'))
				set(openBranchesAtom, [
					...get(openBranchesAtom),
					...GROUPED.filter((kind) => kind !== 'routine').map(
						(kind) => groupId(id, path, kind),
					),
				]);

			return nodes;
		} catch (error) {
			// only what the connection itself says: a schema that may not be read does
			// not make the rest of it look closed
			if (path.length === 0)
				set(serversAtom, {
					...get(serversAtom),
					[id]: dbErrorOf(error),
				});

			throw error;
		}
	},
);

/** What is being looked for in what is closed: how much of it was read, and of how much. */
export const searchingAtom = atom<{ done: number; total: number } | null>(null);

let searches = 0;

/** Stops looking in what is closed; what was read stays. */
export const stopSearchAtom = atom(null, (get, set) => {
	searches += 1;
	set(searchingAtom, null);

	// the one that is being read is not waited for
	for (const id of Object.keys(get(serversAtom)))
		void ipc()
			.data.cancel(id)
			.catch(() => undefined);
});

/** The branches with schemas or objects in them that were not read, of what is connected. */
const closedAtom = atom((get) => {
	const branches = get(branchesAtom);
	const servers = get(serversAtom);
	const isSeen = get(isSeenAtom);

	return (get(connectionsAtom) ?? []).flatMap((connection) => {
		const server = servers[connection.id];

		// one that is not open is not opened for this: it may ask for a password, or a VPN
		if (!server || 'kind' in server || connection.engine === 'redis')
			return [];

		return Object.entries(branches).flatMap(([branch, nodes]) => {
			const { id, path } = readBranch(branch);

			return id === connection.id
				? nodes.flatMap(({ hasChildren, kind, name }) => {
						const way = [...path, { kind, name }];
						const own = branchId(id, way);

						return hasChildren &&
							(kind === 'database' || kind === 'schema') &&
							!(own in branches) &&
							isSeen(connection, way)
							? [own]
							: [];
					})
				: [];
		});
	});
});

/** How many schemas and databases of what is connected were not read. */
export const closedCountAtom = atom((get) => get(closedAtom).length);

/**
 * Reads the schemas that were not opened, so that a search looks in them too. One after
 * another: a server is not asked for all of its catalog at once.
 */
export const searchClosedAtom = atom(null, async (get, set) => {
	const mine = (searches += 1);
	const tried = new Set<string>();
	const next = () => get(closedAtom).find((branch) => !tried.has(branch));

	for (let branch = next(); branch; branch = next()) {
		tried.add(branch);
		set(searchingAtom, {
			done: tried.size - 1,
			// a database that is read may have schemas of its own
			total:
				tried.size +
				get(closedAtom).filter((one) => !tried.has(one)).length,
		});
		// one that may not be read does not end the search
		await set(loadBranchAtom, branch).catch(() => undefined);
		if (mine !== searches) return;
	}

	set(searchingAtom, null);
});

const isOf = (id: string) => (branch: string) => readBranch(branch).id === id;

/** Forgets what is known of a connection: it is asked again, or it is gone. */
const forgetAtom = atom(null, (get, set, id: string) => {
	const isMine = isOf(id);
	const { [id]: _server, ...servers } = get(serversAtom);

	set(treeRevisionAtom, (count) => count + 1);
	set(serversAtom, servers);
	set(namesAtom, namesBut(get(namesAtom), id));
	set(
		branchesAtom,
		Object.fromEntries(
			Object.entries(get(branchesAtom)).filter(
				([branch]) => !isMine(branch),
			),
		),
	);
});

/** Closes a connection and all that is open of it. */
export const disconnectAtom = atom(null, async (get, set, id: string) => {
	const isMine = isOf(id);

	set(
		openBranchesAtom,
		get(openBranchesAtom).filter((branch) => !isMine(branch)),
	);
	set(forgetAtom, id);
	await ipc().data.close(id);
});

/** Reads again what is open of a connection, leaving it on show meanwhile. */
export const refreshConnectionAtom = atom(
	null,
	async (get, set, id: string) => {
		const isMine = isOf(id);
		// a folder of kinds is of the tree: the server has nothing to say of it
		const open = get(openBranchesAtom).filter(
			(branch) => isMine(branch) && !groupOf(branch),
		);
		const known = get(branchesAtom);

		set(namesAtom, namesBut(get(namesAtom), id));
		// what is closed is read when it opens
		set(
			branchesAtom,
			Object.fromEntries(
				Object.entries(known).filter(
					([branch]) => !isMine(branch) || open.includes(branch),
				),
			),
		);

		// from the root: a branch of one that is gone is not asked for
		for (const branch of open.toSorted(
			(one, other) => one.length - other.length,
		))
			await set(loadBranchAtom, branch).catch(() => undefined);

		set(treeRevisionAtom, (count) => count + 1);
	},
);

export const saveConnectionAtom = atom(
	null,
	async (
		get,
		set,
		{
			connection,
			password,
		}: { connection: DbConnection; password?: string },
	) => {
		const isNew = !get(connectionsAtom)?.some(
			({ id }) => id === connection.id,
		);
		const filterId = get(configAtom)?.data.defaultFilter;

		set(connectionsAtom, await ipc().data.save(connection, password));
		set(forgetAtom, connection.id);
		if (isNew && filterId)
			await set(chooseFilterAtom, {
				branch: branchId(connection.id),
				filterId,
			});
	},
);

export const removeConnectionAtom = atom(null, async (get, set, id: string) => {
	await set(disconnectAtom, id);
	set(connectionsAtom, await ipc().data.remove(id));
	await set(forgetFiltersAtom, id);
});

const asked = new Set<string>();

/** Reads the names of a database of a connection once; an editor works without them. */
export const loadNamesAtom = atom(
	null,
	async (
		get,
		set,
		{ id, path = [] }: { id: string; path?: readonly DbStep[] },
	) => {
		const key = namesKey(
			id,
			path.find(({ kind }) => kind === 'database')?.name,
		);

		if (get(namesAtom)[key] || asked.has(key)) return;

		asked.add(key);

		try {
			const names = await ipc().data.columns(id, path);

			set(namesAtom, { ...get(namesAtom), [key]: names });
		} catch {
			// nothing to complete with; what is run says what is wrong
		} finally {
			asked.delete(key);
		}
	},
);

/** The last run of each editor, by its pane. */
export const runsAtom = atom<Record<string, Run>>({});

/** The editors that are open, as one text: it only changes when one comes or goes. */
export const queryPanesAtom = atom((get) =>
	get(workspaceAtom)
		.tabs.flatMap(({ panes }) => panes)
		.flatMap(({ id, query }) => (query ? [id] : []))
		.join('\n'),
);

/** Lets go of what the editors that were closed gave: it may be many rows. */
export const tidyRunsAtom = atom(null, (get, set) => {
	const open = new Set(get(queryPanesAtom).split('\n'));
	const runs = get(runsAtom);

	if (Object.keys(runs).some((paneId) => !open.has(paneId)))
		set(
			runsAtom,
			Object.fromEntries(
				Object.entries(runs).filter(([paneId]) => open.has(paneId)),
			),
		);

	const edits = get(editsAtom);

	if (Object.keys(edits).some((paneId) => !open.has(paneId)))
		set(
			editsAtom,
			Object.fromEntries(
				Object.entries(edits).filter(([paneId]) => open.has(paneId)),
			),
		);
});

/** How many rows a run brings at most; remembered. */
export const maxRowsAtom = atomWithStorage('vektora.data-rows', 1000);

/** What is read beside the rows, the value of a cell or all of its row; remembered. */
export const readerViewAtom = atomWithStorage<'row' | 'value'>(
	'vektora.data-reader',
	'value',
);

/** The groups of connections that are folded; remembered. */
export const foldedGroupsAtom = atomWithStorage<readonly string[]>(
	'vektora.data-folded',
	[],
);

/** What was run on each connection, the last first, while the app is open. */
export const pastAtom = atom<Record<string, string[]>>({});

const PAST_MAX = 50;

/** A cell with a very long text brings this much of it when nothing else is said, in kilobytes. */
const CELL_KILOBYTES = 64;

/**
 * Runs a script in the session of an editor. Who calls it asked the person first about
 * what is worse than a read or a plain write: the core refuses what is over `allowed`.
 */
export const runScriptAtom = atom(
	null,
	async (
		get,
		set,
		{
			allowed,
			at,
			database,
			id,
			paneId,
			script,
		}: {
			allowed: DbRisk;
			at: TextPlace;
			/** The database or the namespace the editor was opened for. */
			database?: string;
			id: string;
			paneId: string;
			script: string;
		},
	) => {
		if (get(runsAtom)[paneId]?.isRunning) return;

		let run = newRun(Date.now(), at);
		let frame = 0;
		const show = () => {
			frame = 0;
			set(runsAtom, { ...get(runsAtom), [paneId]: run });
		};

		show();

		const end = (error?: DbError) => {
			cancelAnimationFrame(frame);
			run = endRun(run, error);
			show();
		};

		try {
			await ipc().data.run(
				{
					database,
					editor: paneId,
					id,
					options: {
						allowed,
						limits: {
							maxBytes: 32 * 1024 * 1024,
							maxCell:
								(get(configAtom)?.data.cellKilobytes ||
									CELL_KILOBYTES) * 1024,
							maxRows: get(maxRowsAtom),
						},
						timeoutMs: statementMs(
							get(connectionsAtom)?.find(
								(one) => one.id === id,
							) ?? {
								statementSeconds: 0,
							},
							get(configAtom)?.data,
						),
					},
					script,
				},
				(event) => {
					run = withEvent(run, event);
					// many pages of rows in one frame are drawn once
					frame ||= requestAnimationFrame(show);
				},
			);
			end();
		} catch (error) {
			end(dbErrorOf(error));
		}

		const past = get(pastAtom);

		set(pastAtom, {
			...past,
			[id]: [
				script,
				...(past[id] ?? []).filter((one) => one !== script),
			].slice(0, PAST_MAX),
		});
	},
);

/** Opens an editor of a connection in a tab, with a script; it can be run at once. */
export const openQueryAtom = atom(
	null,
	(
		get,
		set,
		{
			connection,
			isRun = false,
			path = [],
			text = '',
			title,
		}: {
			connection: DbConnection;
			isRun?: boolean;
			/** What it is about, to complete with its names. */
			path?: readonly DbStep[];
			text?: string;
			title?: string;
		},
	) => {
		const paneId = crypto.randomUUID();
		const database = path.find(({ kind }) => kind === 'database')?.name;
		const from = get(activePaneAtom);

		set(
			workspaceAtom,
			openTab(
				get(workspaceAtom),
				{
					id: paneId,
					// the files and the changes beside it go on being the ones of where one was
					cwd: from?.cwd ?? from?.launch.cwd,
					kind: 'query',
					launch: { args: [], command: '' },
					query: {
						connectionId: connection.id,
						database,
						runsOnOpen: isRun,
						text,
					},
					title: title ?? connection.name,
				},
				{ icon: 'database' },
			),
		);

		return paneId;
	},
);

/** Changes what an editor of a connection has. */
export const editQueryAtom = atom(
	null,
	(
		get,
		set,
		{
			change,
			paneId,
		}: {
			change: Partial<{
				connectionId: string;
				runsOnOpen: boolean;
				text: string;
			}>;
			paneId: string;
		},
	) => {
		const query = get(workspaceAtom)
			.tabs.flatMap(({ panes }) => panes)
			.find(({ id }) => id === paneId)?.query;

		if (query)
			set(updatePaneAtom, {
				change: { query: { ...query, ...change } },
				paneId,
			});
	},
);
