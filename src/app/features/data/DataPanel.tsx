import { drawDatabase } from '../viewers/dbml/dbml.write.ts';
import { newDraftAtom } from '../viewers/documents.store.ts';
import {
	Button,
	EmptyState,
	Icon,
	type IconName,
	Input,
	Spinner,
	toast,
	Tooltip,
	Tree,
	type TreeNode,
	useDialogs,
	VisuallyHidden,
} from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { type MouseEvent, useDeferredValue, useEffect, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import {
	type DbConnectionInfo,
	type DbError,
	type DbNode,
} from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { MENU_ICONS } from '../menus/menu-icons.ts';
import { type MenuItem, showMenu } from '../menus/menu.model.ts';
import {
	CAUSES,
	jdbcProblemOf,
	remediesOf,
	STAGES,
} from './connection/outcome.model.ts';
import { configAtom } from '../../store/config.store.ts';
import { colorProps, readHex } from '../workspace/tabs/tab-color.model.ts';
import { ConnectionDialog } from './connection/ConnectionDialog.tsx';
import {
	branchesAtom,
	branchId,
	closedCountAtom,
	connectionAskAtom,
	connectionsAtom,
	connectionsErrorAtom,
	disconnectAtom,
	foldedGroupsAtom,
	loadBranchAtom,
	loadConnectionsAtom,
	openBranchesAtom,
	openingAtom,
	stopOpeningAtom,
	openQueryAtom,
	nodeIn,
	readBranch,
	refreshConnectionAtom,
	removeConnectionAtom,
	searchClosedAtom,
	searchingAtom,
	serversAtom,
	stopSearchAtom,
	treeRevisionAtom,
} from './data.store.ts';
import { GROUPED, groupId, groupOf } from './branches.model.ts';
import { EngineMark } from './EngineMark.tsx';
import { estimateOf } from './export/export.model.ts';
import {
	exportAskAtom,
	exportsAtom,
	exportsOpenAtom,
} from './export/exports.store.ts';
import { FilterDialog } from './filters/FilterDialog.tsx';
import {
	chooseFilterAtom,
	filterAskAtom,
	filterOfAtom,
	filtersAtom,
	isSeenAtom,
} from './filters/filters.store.ts';
import {
	addressOf,
	dbErrorDetail,
	dbErrorLine,
	dbErrorOf,
	dbErrorText,
	ENGINES,
	nameIn,
	newConnection,
	tableName,
} from './engines.ts';
import { isByJdbc } from './jdbc/jdbc.model.ts';
import { lookAt } from './look.model.ts';
import styles from './DataPanel.module.css';
import tools from '../tool-order/tools.module.css';

const ICONS: Readonly<Record<DbNode['kind'], IconName>> = {
	collection: 'layers',
	column: 'minus',
	database: 'database',
	index: 'list',
	key: 'key',
	prefix: 'folder',
	routine: 'braces',
	schema: 'folder',
	table: 'table',
	view: 'eye',
};

/** What holds rows that can be looked at. */
const HAS_ROWS = new Set<DbNode['kind']>([
	'collection',
	'key',
	'table',
	'view',
]);

const plain = (text: string) => text.toLowerCase();

/** How a connection is, told in one line under its name. */
const ConnectionState = ({
	connection,
	error,
	isConnected,
}: {
	connection: DbConnectionInfo;
	error?: DbError;
	isConnected: boolean;
}) => {
	const texts = useAppTexts().data;
	const opening = useAtomValue(openingAtom)[connection.id];
	const isJdbc = isByJdbc(useAtomValue(configAtom)?.data.jdbc, connection);
	const cause = error?.cause;
	const problem = error && jdbcProblemOf(error, isJdbc);

	if (opening !== undefined) {
		// what is told is the step it is in: the one after the last it took
		const stage = STAGES[opening ? STAGES.indexOf(opening) + 1 : 0];

		return (
			<span className={styles.where} data-tone='info'>
				<Icon className={styles.turning} name='loader' size='sm' />
				{texts.connection.opening(
					stage && texts.connection.steps[stage].toLowerCase(),
				)}
			</span>
		);
	}

	return error ? (
		<span
			className={styles.where}
			data-failed=''
			data-tone={cause ? CAUSES[cause].tone : 'danger'}
			title={dbErrorLine(error, texts.errors)}
		>
			<Icon name={cause ? CAUSES[cause].icon : 'x-circle'} size='sm' />
			<span>
				{problem
					? texts.jdbc.problems[problem].title
					: cause
						? texts.connection.causes[cause].title
						: dbErrorText(error, texts.errors)}
			</span>
			<VisuallyHidden>{texts.states.failed}</VisuallyHidden>
		</span>
	) : (
		<span
			className={styles.where}
			data-tone={isConnected ? 'success' : undefined}
		>
			{isConnected && <Icon name='check-circle' size='sm' />}
			<span>
				{addressOf(connection)}
				{isJdbc && connection.engine !== 'jdbc' && ' · JDBC'}
			</span>
			<VisuallyHidden>
				{texts.states[isConnected ? 'connected' : 'idle']}
			</VisuallyHidden>
		</span>
	);
};

/** What can be done about how a connection is, with no form to look for. */
const ConnectionAction = ({
	connection,
	error,
	isOpen,
	onRetry,
}: {
	connection: DbConnectionInfo;
	error?: DbError;
	/** What is under it is on show, with its own way to try again. */
	isOpen: boolean;
	onRetry: () => void;
}) => {
	const texts = useAppTexts().data.connection;
	const isOpening = connection.id in useAtomValue(openingAtom);
	const stop = useSetAtom(stopOpeningAtom);
	const ask = useSetAtom(connectionAskAtom);
	const isJdbc = isByJdbc(useAtomValue(configAtom)?.data.jdbc, connection);
	const remedy = error && remediesOf(error, connection, isJdbc)[0];
	const isRetry =
		!remedy ||
		remedy === 'retry' ||
		remedy === 'askAccess' ||
		remedy === 'waitMore';

	if (!isOpening && (!error || (isRetry && isOpen))) return null;

	return (
		<Button
			className={styles.action}
			onClick={(event) => {
				// the row opens and closes with the same press
				event.stopPropagation();
				if (isOpening) void stop(connection.id);
				else if (isRetry) onRetry();
				else ask({ connection, field: remedy, isNew: false });
			}}
			onDoubleClick={(event) => event.stopPropagation()}
			size='sm'
			// the menu of the row has the same for who goes by the keyboard
			tabIndex={-1}
			variant='outlined'
		>
			{isOpening
				? texts.stop
				: isRetry
					? texts.remedies.retry
					: texts.remedies[remedy]}
		</Button>
	);
};

/** Tells that a filter leaves something out, and opens it. */
const FilterMark = ({ branch, name }: { branch: string; name: string }) => {
	const texts = useAppTexts().data.filters;
	const ask = useSetAtom(filterAskAtom);

	return (
		<Tooltip content={texts.isFiltered(name)} describes={false}>
			<button
				aria-label={texts.isFiltered(name)}
				className={styles.filtered}
				onClick={(event) => {
					event.stopPropagation();
					ask(branch);
				}}
				// the menu of the row has the same for who goes by the keyboard
				tabIndex={-1}
				type='button'
			>
				<Icon name='filter' size='sm' />
			</button>
		</Tooltip>
	);
};

/** Looks in the schemas that were not opened, when somebody searches. */
const SearchClosed = () => {
	const texts = useAppTexts().data;
	const count = useAtomValue(closedCountAtom);
	const searching = useAtomValue(searchingAtom);
	const search = useSetAtom(searchClosedAtom);
	const stop = useSetAtom(stopSearchAtom);

	if (!searching && count === 0) return null;

	return (
		<p className={styles.closed} role='status'>
			{searching ? (
				<>
					<Icon className={styles.turning} name='loader' size='sm' />
					<span>
						{texts.searchingClosed(searching.done, searching.total)}
					</span>
					<Button onClick={() => stop()} size='sm' variant='ghost'>
						{texts.stopSearch}
					</Button>
				</>
			) : (
				<Button
					icon='search'
					onClick={() => void search()}
					size='sm'
					variant='ghost'
				>
					{texts.searchClosed(count)}
				</Button>
			)}
		</p>
	);
};

/**
 * The databases of the person: their connections, and what each one has. A table is
 * looked at with two presses; the rest is in the menu of each row.
 *
 * @returns data panel
 */
export const DataPanel = () => {
	const texts = useAppTexts().data;
	const connections = useAtomValue(connectionsAtom);
	const readsOnly = useAtomValue(configAtom)?.data.readOnly ?? true;
	const pageRows = useAtomValue(configAtom)?.data.pageRows;
	const problem = useAtomValue(connectionsErrorAtom);
	const servers = useAtomValue(serversAtom);
	const branches = useAtomValue(branchesAtom);
	const [open, setOpen] = useAtom(openBranchesAtom);
	const load = useSetAtom(loadConnectionsAtom);
	const loadBranch = useSetAtom(loadBranchAtom);
	const ask = useSetAtom(connectionAskAtom);
	const openQuery = useSetAtom(openQueryAtom);
	const newDraft = useSetAtom(newDraftAtom);
	const askExport = useSetAtom(exportAskAtom);
	const hasExports = useAtomValue(exportsAtom).length > 0;
	const showExports = useSetAtom(exportsOpenAtom);
	const refresh = useSetAtom(refreshConnectionAtom);
	const disconnect = useSetAtom(disconnectAtom);
	const remove = useSetAtom(removeConnectionAtom);
	const dialogs = useDialogs();
	const [folded, setFolded] = useAtom(foldedGroupsAtom);
	const [filter, setFilter] = useState('');
	// what is written does not wait for thousands of tables to be looked through
	const sought = useDeferredValue(filter);
	const wanted = plain(sought.trim());
	const isSeen = useAtomValue(isSeenAtom);
	const filterOf = useAtomValue(filterOfAtom);
	const filters = useAtomValue(filtersAtom);
	const chooseFilter = useSetAtom(chooseFilterAtom);
	const askFilter = useSetAtom(filterAskAtom);
	const search = useSetAtom(searchClosedAtom);
	const stopSearch = useSetAtom(stopSearchAtom);
	const groupsKinds = useAtomValue(configAtom)?.data.groupByKind ?? true;
	// what was folded while something is searched: all that leads to a match is open
	const [shut, setShut] = useState<readonly string[]>([]);
	const revision = useAtomValue(treeRevisionAtom);

	useEffect(() => {
		void load();
	}, [load]);

	const add = () =>
		ask({
			connection: { ...newConnection(), readOnly: readsOnly },
			isNew: true,
		});

	if (!connections)
		return (
			<div className={styles.panel}>
				<Spinner label={texts.loading} />
				<ConnectionDialog />
			</div>
		);
	if (connections.length === 0)
		return (
			<div className={styles.panel}>
				<EmptyState
					action={
						<Button icon='plus' onClick={add} size='sm'>
							{texts.add}
						</Button>
					}
					icon='database'
					title={problem ? texts.unreadable : texts.empty}
				>
					{problem || texts.emptyHint}
				</EmptyState>
				<ConnectionDialog />
			</div>
		);

	const ofBranch = (branch: string) => {
		const { id, path } = readBranch(branch);
		const connection = connections.find((one) => one.id === id);
		const node = nodeIn(
			branches[branchId(id, path.slice(0, -1))],
			path.at(-1),
		);

		return { connection, node, path };
	};

	/** What a branch has, as the tree takes it; what is not known is asked when it opens. */
	const childrenOf = (
		id: string,
		path: Parameters<typeof branchId>[1] = [],
	): TreeNode[] | undefined => {
		const connection = connections.find((one) => one.id === id);
		const known = branches[branchId(id, path)]
			?.map((node) => ({
				node,
				way: [...path, { kind: node.kind, name: node.name }],
			}))
			.filter(({ way }) => !connection || isSeen(connection, way));
		const drawn = known?.map(({ node, way }): TreeNode => ({
			id: branchId(id, way),
			children: node.hasChildren ? childrenOf(id, way) : undefined,
			hasChildren: node.hasChildren,
			label: node.name,
		}));
		const kinds = GROUPED.filter((kind) =>
			known?.some(({ node }) => node.kind === kind),
		);

		// with only tables there is nothing to put apart
		if (!known || !groupsKinds || kinds.length < 2) return drawn;

		return [
			...kinds.map((kind): TreeNode => ({
				id: groupId(id, path, kind),
				children: drawn!.filter(
					(_, place) => known[place]!.node.kind === kind,
				),
				hasChildren: true,
				label: texts.kinds[kind],
			})),
			...drawn!.filter(
				(_, place) =>
					!(GROUPED as readonly string[]).includes(
						known[place]!.node.kind,
					),
			),
		];
	};
	/** What leads to something that was found. */
	const ways = new Set<string>();

	/** The branches that have what is searched, with the ones on the way to them. */
	const filtered = (nodes: readonly TreeNode[], isRoot = false): TreeNode[] =>
		nodes.flatMap((node) => {
			const { kind } = isRoot
				? {}
				: (readBranch(node.id).path.at(-1) ?? {});

			// a column is of its table: it is not looked for by itself
			if (kind === 'column' || kind === 'index') return [node];
			// a folder of the tree is not something of the database
			if (!groupOf(node.id) && plain(node.label).includes(wanted))
				return [node];

			const children = node.children && filtered(node.children);
			const isWay = children?.some(({ id }) => {
				const last = readBranch(id).path.at(-1)?.kind;

				return last !== 'column' && last !== 'index';
			});

			if (!isWay) return [];

			ways.add(node.id);

			return [{ ...node, children }];
		});

	const roots = connections.map((connection): TreeNode => ({
		id: branchId(connection.id),
		children: childrenOf(connection.id),
		hasChildren: true,
		label: connection.name,
	}));
	const nodes = wanted ? filtered(roots, true) : roots;
	const expanded = wanted
		? [
				...open.filter((branch) => !ways.has(branch)),
				...[...ways].filter((branch) => !shut.includes(branch)),
			]
		: open;
	const expand = (next: readonly string[]) => {
		if (!wanted) return setOpen(next);

		// what a search opens closes with it: only what is not on its way is remembered
		setShut([...ways].filter((branch) => !next.includes(branch)));
		setOpen([
			...open.filter((branch) => ways.has(branch)),
			...next.filter((branch) => !ways.has(branch)),
		]);
	};

	const look = (branch: string) => {
		const { connection, node, path } = ofBranch(branch);
		const text =
			connection &&
			lookAt(connection.engine, path, node?.detail, '', pageRows);

		if (connection && text)
			openQuery({
				connection,
				isRun: true,
				path,
				text,
				title: path.at(-1)!.name,
			});
	};
	const copy = (text: string) => {
		void navigator.clipboard.writeText(text);
		toast(texts.copied, { tone: 'success' });
	};
	const showDdl = async (branch: string) => {
		const { connection, path } = ofBranch(branch);

		if (!connection) return;

		try {
			openQuery({
				connection,
				path,
				text: await ipc().data.ddl(connection.id, path),
				title: path.at(-1)!.name,
			});
		} catch (error) {
			const told = dbErrorOf(error);

			toast(dbErrorText(told, texts.errors), {
				description: dbErrorDetail(told),
				tone: 'danger',
			});
		}
	};
	const drawDbml = async (branch: string) => {
		const { connection, path } = ofBranch(branch);

		if (!connection) return;

		try {
			// one after another: they go by the same session
			const tables = await ipc().data.columns(connection.id, path);
			const rest = await ipc().data.blueprint(connection.id, path);

			const { extension, text } = drawDatabase(tables, rest);

			newDraft({
				extension,
				text,
				name: path.at(-1)?.name ?? connection.name,
			});
			if (rest.missing.length > 0)
				toast(texts.dbmlMissing, {
					description: texts.dbmlWithout(
						rest.missing
							.map((part) => texts.dbmlParts[part])
							.join(', '),
					),
					tone: 'warning',
				});
		} catch (error) {
			const told = dbErrorOf(error);

			toast(dbErrorText(told, texts.errors), {
				description: dbErrorDetail(told),
				tone: 'danger',
			});
		}
	};
	const removeIt = async (connection: DbConnectionInfo) => {
		const isSure = await dialogs.confirm({
			confirmLabel: texts.remove,
			message: texts.removeMessage,
			icon: 'trash',
			title: texts.removeTitle(connection.name),
			tone: 'danger',
		});

		if (!isSure) return;

		try {
			await remove(connection.id);
		} catch (error) {
			const told = dbErrorOf(error);

			toast(dbErrorText(told, texts.errors), {
				description: dbErrorDetail(told),
				tone: 'danger',
			});
		}
	};

	/** Which objects of a branch are seen: one of the filters there are, or another. */
	const filterMenu = (branch: string): MenuItem => {
		const { id, path } = readBranch(branch);
		const now = filterOf(id, path);
		const isOwn = now?.branch === branch;

		return {
			icon: MENU_ICONS.filter,
			label: texts.filters.menu,
			type: 'submenu',
			items: [
				...(path.length > 0
					? ([
							{
								id: 'inherit',
								icon: MENU_ICONS.asSql,
								checked: !isOwn,
								label: texts.filters.inherit,
								onSelect: () => void chooseFilter({ branch }),
							},
						] satisfies MenuItem[])
					: []),
				{
					id: 'none',
					icon: MENU_ICONS.hidden,
					checked: (isOwn || path.length === 0) && !now?.filter,
					label: texts.filters.none,
					onSelect: () =>
						void chooseFilter({
							branch,
							filterId: path.length > 0 ? '' : undefined,
						}),
				},
				...filters.map((filter): MenuItem => ({
					id: filter.id,
					icon: MENU_ICONS.filter,
					checked: isOwn && now.filter?.id === filter.id,
					label: filter.name,
					onSelect: () =>
						void chooseFilter({ branch, filterId: filter.id }),
				})),
				{ type: 'separator' },
				{
					id: 'write',
					icon: MENU_ICONS.edit,
					label: now?.filter
						? texts.filters.edit
						: texts.filters.another,
					onSelect: () => askFilter(branch),
				},
			],
		};
	};
	const connectionMenu = (connection: DbConnectionInfo): MenuItem[] => [
		{
			id: 'query',
			icon: MENU_ICONS.add,
			label: texts.newQuery,
			onSelect: () => openQuery({ connection }),
		},
		...(connection.engine === 'redis'
			? []
			: [filterMenu(branchId(connection.id))]),
		{ type: 'separator' },
		{
			id: 'edit',
			icon: MENU_ICONS.edit,
			label: texts.edit,
			onSelect: () => ask({ connection, isNew: false }),
		},
		{
			id: 'duplicate',
			icon: MENU_ICONS.duplicate,
			label: texts.duplicate,
			onSelect: () =>
				ask({
					connection: {
						...connection,
						id: crypto.randomUUID(),
						name: texts.copyOf(connection.name),
					},
					isNew: true,
				}),
		},
		{ type: 'separator' },
		{
			id: 'refresh',
			icon: MENU_ICONS.refresh,
			label: texts.refresh,
			onSelect: () => void refresh(connection.id),
		},
		{
			id: 'disconnect',
			disabled: !servers[connection.id],
			icon: MENU_ICONS.disconnect,
			label: texts.disconnect,
			onSelect: () => void disconnect(connection.id),
		},
		{ type: 'separator' },
		{
			id: 'remove',
			icon: MENU_ICONS.remove,
			label: texts.remove,
			tone: 'danger',
			onSelect: () => void removeIt(connection),
		},
	];
	const branchMenu = (branch: string): MenuItem[] => {
		const { connection, node, path } = ofBranch(branch);

		if (!connection || !node) return [];
		if (path.length === 0) return connectionMenu(connection);

		const isTable = node.kind === 'table' || node.kind === 'view';
		const sees: MenuItem[] = [
			...(HAS_ROWS.has(node.kind)
				? ([
						{
							id: 'look',
							icon: MENU_ICONS.rows,
							label: texts.look,
							onSelect: () => look(branch),
						},
					] satisfies MenuItem[])
				: []),
			...(isTable && ENGINES[connection.engine].isSql
				? ([
						{
							id: 'ddl',
							icon: MENU_ICONS.structure,
							label: texts.ddl,
							onSelect: () => void showDdl(branch),
						},
						{
							id: 'export',
							icon: MENU_ICONS.export,
							label: texts.exports.menu,
							onSelect: () =>
								askExport({
									connection,
									database: nameIn(path, 'database'),
									estimate: estimateOf(node.detail),
									name: node.name,
									source: {
										condition: '',
										path: [...path],
										type: 'table',
									},
								}),
						},
					] satisfies MenuItem[])
				: []),
			...((node.kind === 'schema' || node.kind === 'database') &&
			ENGINES[connection.engine].isSql
				? ([
						{
							id: 'dbml',
							icon: MENU_ICONS.structure,
							label: texts.dbml,
							onSelect: () => void drawDbml(branch),
						},
					] satisfies MenuItem[])
				: []),
		];

		return [
			...sees,
			...(sees.length > 0
				? ([{ type: 'separator' }] satisfies MenuItem[])
				: []),
			{
				id: 'query',
				icon: MENU_ICONS.add,
				label: texts.newQuery,
				onSelect: () => openQuery({ connection, path }),
			},
			...((node.kind === 'schema' || node.kind === 'database') &&
			connection.engine !== 'redis'
				? [filterMenu(branch)]
				: []),
			{ type: 'separator' },
			{
				id: 'copy',
				icon: MENU_ICONS.copy,
				label: texts.copyName,
				onSelect: () => copy(node.name),
			},
			...(isTable
				? ([
						{
							id: 'copy-whole',
							icon: MENU_ICONS.copyRelative,
							label: texts.copyWholeName,
							onSelect: () =>
								copy(tableName(connection.engine, path)),
						},
					] satisfies MenuItem[])
				: []),
		];
	};
	const branchAt = (event: MouseEvent) =>
		(event.target as Element).closest<HTMLElement>('[data-node]')?.dataset
			.node;

	const drawConnection = (connection: DbConnectionInfo) => {
		const server = servers[connection.id];
		const error = server && 'kind' in server ? server : undefined;
		const reached = server ? 'connected' : 'idle';
		const state = error ? 'failed' : reached;

		return (
			<span
				className={styles.connection}
				{...colorProps(readHex(connection.color))}
			>
				<span className={styles.engine} data-state={state}>
					<EngineMark engine={connection.engine} />
				</span>
				<span className={styles.words}>
					<span className={styles.name}>{connection.name}</span>
					<ConnectionState
						connection={connection}
						error={error}
						isConnected={state === 'connected'}
					/>
				</span>
				<ConnectionAction
					connection={connection}
					error={error}
					isOpen={open.includes(branchId(connection.id))}
					onRetry={() => {
						const branch = branchId(connection.id);

						if (!open.includes(branch)) setOpen([...open, branch]);
						void refresh(connection.id);
					}}
				/>
				{filterOf(connection.id, [])?.filter && (
					<FilterMark
						branch={branchId(connection.id)}
						name={filterOf(connection.id, [])!.filter!.name}
					/>
				)}
				{connection.production && (
					<Tooltip content={texts.productionHint}>
						<span className={styles.production}>
							{texts.production}
						</span>
					</Tooltip>
				)}
				{connection.readOnly && (
					<Tooltip content={texts.readOnlyHint} describes={false}>
						<span
							aria-label={texts.readOnly}
							className={styles.lock}
							role='img'
						>
							<Icon name='lock' size='sm' />
						</span>
					</Tooltip>
				)}
			</span>
		);
	};
	const draw = (treeNode: TreeNode) => {
		const { connection, node, path } = ofBranch(treeNode.id);

		if (connection && path.length === 0) return drawConnection(connection);
		if (!node)
			return groupOf(treeNode.id) ? (
				<span className={styles.node} data-kind='group'>
					<Icon name='folder' size='sm' />
					<span className={styles.name}>{treeNode.label}</span>
					<small>{treeNode.children?.length ?? 0}</small>
				</span>
			) : (
				treeNode.label
			);

		const { column, detail, kind, name } = node;
		const own =
			connection && (kind === 'schema' || kind === 'database')
				? filterOf(connection.id, path)
				: undefined;

		return (
			<span className={styles.node} data-kind={kind}>
				<Icon
					name={
						column?.primaryKey
							? 'key'
							: column?.foreignKey
								? 'link'
								: ICONS[kind]
					}
					size='sm'
				/>
				<span className={styles.name}>{name}</span>
				{detail && <small>{detail}</small>}
				{own?.filter && own.branch === treeNode.id && (
					<FilterMark branch={own.branch} name={own.filter.name} />
				)}
				{HAS_ROWS.has(kind) && (
					<button
						aria-hidden
						className={styles.look}
						onClick={(event) => {
							event.stopPropagation();
							look(treeNode.id);
						}}
						tabIndex={-1}
						title={texts.look}
						type='button'
					>
						<Icon name='play' size='sm' />
					</button>
				)}
			</span>
		);
	};

	const drawTree = (own: readonly TreeNode[], label: string) => (
		<Tree
			expanded={expanded}
			key={revision}
			label={label}
			loadChildren={async (node, signal) => {
				const { id, path } = readBranch(node.id);
				// a tree that is gone waits for nothing: the server is told
				const stop = () =>
					void ipc()
						.data.cancel(id)
						.catch(() => undefined);

				signal.addEventListener('abort', stop, {
					once: true,
				});

				try {
					await loadBranch(node.id);
				} catch (error) {
					// the connection says its own under its name
					if (path.length > 0 && !signal.aborted) {
						const told = dbErrorOf(error);

						toast(dbErrorText(told, texts.errors), {
							description: dbErrorDetail(told),
							tone: 'danger',
						});
					}

					throw error;
				} finally {
					signal.removeEventListener('abort', stop);
				}

				// what is known of them is in the store: the tree draws it from there
				return childrenOf(id, path) ?? [];
			}}
			nodes={own}
			onContextMenu={(event) => {
				const branch = branchAt(event);

				if (!branch) return;

				const { connection, path } = ofBranch(branch);

				showMenu(
					event,
					path.length === 0 && connection
						? connectionMenu(connection)
						: branchMenu(branch),
					{
						label: path.at(-1)?.name ?? connection?.name,
					},
				);
			}}
			onDoubleClick={(event) => {
				const branch = branchAt(event);

				if (!branch) return;

				const { connection, path } = ofBranch(branch);

				if (path.length > 0) look(branch);
				else if (connection) openQuery({ connection });
			}}
			onExpandedChange={expand}
			renderLabel={draw}
		/>
	);
	const isProduction = ({ id }: TreeNode) =>
		connections.find((one) => one.id === readBranch(id).id)?.production ===
		true;
	// apart only when there are of both: a title over all of them says nothing
	const folderOf = ({ id }: TreeNode) =>
		connections.find((one) => one.id === readBranch(id).id)?.folder ?? '';
	const loose = nodes.filter((node) => !folderOf(node));
	const folders = [
		...new Set(connections.flatMap(({ folder }) => folder || [])),
	].toSorted((one, other) => one.localeCompare(other));
	const groups = [
		{
			id: 'production',
			name: texts.groups.production,
			own: loose.filter(isProduction),
		},
		...folders.map((folder) => ({
			id: `folder:${folder}`,
			name: folder,
			own: nodes.filter((node) => folderOf(node) === folder),
		})),
		{
			id: 'others',
			name: texts.groups.others,
			own: loose.filter((node) => !isProduction(node)),
		},
	].filter(({ own }) => own.length > 0);

	return (
		<div className={styles.panel}>
			<header className={styles.head}>
				<Input
					aria-label={texts.filter}
					onChange={(event) => {
						setFilter(event.target.value);
						setShut([]);
						if (!event.target.value) stopSearch();
					}}
					onKeyDown={(event) => {
						if (event.key === 'Enter' && filter.trim())
							void search();
					}}
					placeholder={texts.filter}
					size='sm'
					type='search'
					value={filter}
				/>
				<Button
					className={tools.tool}
					icon='plus'
					iconOnly
					onClick={add}
					size='sm'
					title={texts.add}
					variant='ghost'
				>
					{texts.add}
				</Button>
				{hasExports && (
					<Button
						className={tools.tool}
						icon='download'
						iconOnly
						onClick={() => showExports(true)}
						size='sm'
						title={texts.exports.title}
						variant='ghost'
					>
						{texts.exports.title}
					</Button>
				)}
			</header>
			<div className={styles.tree}>
				{nodes.length === 0 && (
					<p className={styles.note}>{texts.noMatches}</p>
				)}
				{wanted && <SearchClosed />}
				{groups.length < 2 && folders.length === 0
					? nodes.length > 0 && drawTree(nodes, texts.title)
					: groups.map(({ id, name, own }) => {
							const isFolded = !wanted && folded.includes(id);

							return (
								<section key={id}>
									<button
										aria-expanded={!isFolded}
										className={styles.group}
										data-group={id}
										onClick={() =>
											setFolded(
												isFolded
													? folded.filter(
															(one) => one !== id,
														)
													: [...folded, id],
											)
										}
										type='button'
									>
										<Icon
											name={
												isFolded
													? 'chevron-right'
													: 'chevron-down'
											}
											size='sm'
										/>
										{id.startsWith('folder:') && (
											<Icon name='folder' size='sm' />
										)}
										{name}
										<small>{own.length}</small>
									</button>
									{!isFolded &&
										drawTree(
											own,
											`${texts.title}: ${name}`,
										)}
								</section>
							);
						})}
			</div>
			<ConnectionDialog />
			<FilterDialog />
		</div>
	);
};
