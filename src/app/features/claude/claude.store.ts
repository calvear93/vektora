import { errorWords } from '../../ipc/error-words.ts';
import { atom } from 'jotai';
import {
	type ClaudeView,
	type HarnessAccess,
	type ServerChange,
} from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { draftConfigAtom, updateDraftAtom } from '../../store/config.store.ts';
import { activeProviderAtom } from '../agents/agents.store.ts';
import { shownAccountAtom } from './accounts/accounts.store.ts';
import { closeSettingsAtom } from '../settings/settings-draft.store.ts';
import { openPaneAtom } from '../workspace/workspace.store.ts';
import { addsSomething, NO_ACCESS, withRules } from './access.model.ts';

/** The folder whose servers and rules are on show; empty for what rules everywhere. */
export const claudeFolderAtom = atom('');

/** What was read of a folder, or why it could not be. */
export interface ReadView {
	accountId: string;
	folder: string;
	problem?: string;
	view?: ClaudeView;
}

const readAtom = atom<ReadView | null>(null);

/** What rules in the folder on show; nothing while it is read. */
export const claudeViewAtom = atom((get) => {
	const read = get(readAtom);

	return read?.folder === get(claudeFolderAtom) &&
		read.accountId === get(shownAccountAtom)
		? read
		: null;
});

const words = (error: unknown) => errorWords(error);

/** Reads again what Claude is set to in the folder on show. Nothing is run. */
export const loadClaudeAtom = atom(null, async (get, set) => {
	const folder = get(claudeFolderAtom);
	const accountId = get(shownAccountAtom);

	// the answer of a folder that is not on show any more is dropped: it would leave the
	// page of the one that is with nothing, until it is read again
	const isShown = () =>
		get(claudeFolderAtom) === folder && get(shownAccountAtom) === accountId;

	try {
		const view = await ipc().claude.view(
			folder || null,
			accountId || undefined,
		);

		if (isShown()) set(readAtom, { accountId, folder, view });
	} catch (error) {
		if (isShown())
			set(readAtom, { accountId, folder, problem: words(error) });
	}
});

/** Changes the servers of Claude, which does it itself, and reads them again. */
export const changeServerAtom = atom(
	null,
	async (get, set, change: ServerChange) => {
		try {
			await ipc().claude.change(
				get(claudeFolderAtom) || null,
				change,
				get(shownAccountAtom) || undefined,
			);
		} catch (error) {
			throw new Error(words(error), { cause: error });
		} finally {
			await set(loadClaudeAtom);
		}
	},
);

/** What the harness on show adds to the rules of Claude. */
export const accessAtom = atom((get) => {
	const known = get(draftConfigAtom)?.agents.access[get(claudeFolderAtom)];

	return known ? { ...NO_ACCESS, ...known } : NO_ACCESS;
});

/** Changes what the harness of a folder adds. One that adds nothing is not kept. */
export const changeAccessOfAtom = atom(
	null,
	(
		_get,
		set,
		folder: string,
		next: (held: HarnessAccess) => Partial<HarnessAccess>,
	) =>
		set(updateDraftAtom, (config) => {
			const { [folder]: held, ...others } = config.agents.access;
			const known = { ...NO_ACCESS, ...held };
			const access = { ...known, ...next(known) };
			const isKept = addsSomething(access);

			return {
				...config,
				agents: {
					...config.agents,
					access: isKept ? { ...others, [folder]: access } : others,
				},
			};
		}),
);

/** Changes what the harness on show adds. */
export const changeAccessAtom = atom(
	null,
	(get, set, next: (held: HarnessAccess) => Partial<HarnessAccess>) =>
		set(changeAccessOfAtom, get(claudeFolderAtom), next),
);

/** Adds servers of the app, and gives them to the harness on show. */
export const addOwnServersAtom = atom(
	null,
	async (
		get,
		set,
		servers: Readonly<Record<string, Record<string, unknown>>>,
	) => {
		await set(updateDraftAtom, (config) => ({
			...config,
			agents: {
				...config.agents,
				servers: { ...config.agents.servers, ...servers },
			},
		}));

		if (get(claudeFolderAtom))
			await set(changeAccessAtom, (held) => ({
				servers: [
					...new Set([...held.servers, ...Object.keys(servers)]),
				],
			}));
	},
);

/** Forgets a server of the app, and takes it from every harness that had it. */
export const removeOwnServerAtom = atom(null, (_get, set, name: string) =>
	set(updateDraftAtom, (config) => {
		const { [name]: _, ...servers } = config.agents.servers;

		return {
			...config,
			agents: {
				...config.agents,
				servers,
				access: Object.fromEntries(
					Object.entries(config.agents.access)
						.map(([folder, held]) => ({
							folder,
							held: {
								...held,
								servers: held.servers.filter(
									(known) => known !== name,
								),
							},
						}))
						.filter(({ held }) => addsSomething(held))
						.map(({ folder, held }) => [folder, held]),
				),
			},
		};
	}),
);

/** A file of a project, as it is and as it would be with the rules of its harness. */
export interface WrittenRules {
	after: string;
	before: string;
	/** Whether the file is there. */
	isThere: boolean;
	path: string;
}

const settingsPath = (folder: string) => `${folder}/.claude/settings.json`;

/** What the settings of the project on show would be with the rules of its harness. */
export const previewRulesAtom = atom(
	null,
	async (get): Promise<WrittenRules | null> => {
		const folder = get(claudeFolderAtom);
		const path = settingsPath(folder);
		const files = await ipc()
			.files.list(`${folder}/.claude`)
			.catch(
				// the folder is not there yet
				() => [],
			);
		const isThere = files.some(({ name }) => name === 'settings.json');
		const file = isThere ? await ipc().files.read(path) : null;

		// half of a file is not one to write again
		if (file && (file.binary || file.truncated)) return null;

		const before = file?.text ?? '';
		const after = withRules(before, get(accessAtom));

		return after === null ? null : { after, before, isThere, path };
	},
);

/**
 * Takes the rules of the harness on show to the settings of its project, as they were
 * shown, and out of Vektora: from there they are for everyone. It fails when the file
 * is not the one that was shown any more.
 */
export const writeRulesAtom = atom(
	null,
	async (get, set, { after, before, path }: WrittenRules) => {
		const folder = get(claudeFolderAtom);
		const now = await set(previewRulesAtom);

		if (now?.before !== before || now.after !== after) return false;
		if (!now.isThere)
			await ipc()
				.files.create(`${folder}/.claude`, true)
				.catch(() => undefined);

		await ipc().files.write(path, after);
		await set(changeAccessAtom, ({ servers, tools }) => ({
			...NO_ACCESS,
			servers,
			tools,
		}));
		await set(loadClaudeAtom);

		return true;
	},
);

/** Enters a server that asks who is there, in a terminal: Claude says how it goes. */
export const loginServerAtom = atom(null, async (get, set, name: string) => {
	const id = get(activeProviderAtom)?.id;
	const command = get(draftConfigAtom)?.providers.find(
		(provider) => provider.id === id,
	)?.command;

	if (!command) return;

	if (!(await set(closeSettingsAtom))) return;

	set(openPaneAtom, {
		id: crypto.randomUUID(),
		cwd: get(claudeFolderAtom) || undefined,
		kind: 'terminal',
		title: name,
		launch: {
			...(get(shownAccountAtom) && { accountId: get(shownAccountAtom) }),
			args: ['mcp', 'login', name],
			command,
			cwd: get(claudeFolderAtom) || undefined,
			env: {},
		},
	});
});
