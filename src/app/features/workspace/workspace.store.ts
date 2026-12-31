import { atom, type Getter, type Setter } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { type Config, type ShellProfile } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { type TabsLayout } from '../../layout/layout.model.ts';
import {
	configAtom,
	configOf,
	configSaved,
	draftConfigAtom,
	updateConfigAtom,
} from '../../store/config.store.ts';
import { forgetLook, keepLook, lookOfFolder } from './folder-look.model.ts';
import { mixColors } from './tabs/mix-colors.model.ts';
import {
	apiFilesAtom,
	loadApiFileAtom,
	paneChange,
} from '../api/client/api-files.store.ts';
import {
	type ApiOpen,
	type ApiTab,
	NOTHING_OPEN,
	openTab as openApiTab,
} from '../api/client/api-tabs.model.ts';
import { ownerFor } from '../files/files-place.model.ts';
import { tidyPath } from '../files/files.model.ts';
import { followTabsAtom } from '../notifications/notifications.store.ts';
import { localFolder } from '../terminal/cwd.model.ts';
import {
	disposeSession,
	getSession,
	paneOfPty,
} from '../terminal/terminal.registry.ts';
import { disposePage } from '../viewers/html/page.registry.ts';
import { parseHttpFile } from '../viewers/http/http.model.ts';
import { endRunsOf, hasRuns } from '../api/run/running.registry.ts';
import { viewOf } from '../viewers/language.model.ts';
import {
	endNotebookOf,
	runningNotebooks,
} from '../viewers/notebook/kernel.registry.ts';
import {
	asksBeforeClosing,
	type CloseQuestion,
	confirmCloseOf,
	runningIn,
} from './close-guard.model.ts';
import { type Edge, type Zone } from './pane-layout.model.ts';
import { startOfFolder } from './folder-start.model.ts';
import { isHomeFolder, notePlaceAtom } from '../home/places.store.ts';
import { rememberTabAtom } from './tab-history.store.ts';
import {
	agentInPlace,
	activePane,
	assignTab,
	canSplit,
	closePane,
	closeTab,
	cycleTab,
	dockPane,
	draftPath,
	EMPTY_WORKSPACE,
	focusPane,
	foldTab,
	freeTab,
	groupTab,
	newGroup,
	isTabColor,
	layoutFrom,
	namingPane,
	nestTabs,
	type NewPane,
	openDocument,
	openTab,
	otherTabs,
	type Pane,
	popPane,
	restartPane,
	shellInPlace,
	readSession,
	type SavedTab,
	saveSession,
	sendPane,
	settleDocks,
	setStars,
	shiftTab,
	splitTab,
	styleTab,
	type Tab,
	TAB_COLORS,
	type TabColor,
	type TabGroup,
	type TabLook,
	ungroup,
	updateGroup,
	updatePane,
	type Workspace,
	zoomPane,
} from './tabs.model.ts';
import { closedTo, recentAfter } from './switcher/recent.model.ts';

/** The tabs of the window. */
const keptWorkspaceAtom = atom<Workspace>(EMPTY_WORKSPACE);

/** The ids of the tabs, the one last on show first: what a switcher goes through. */
export const recentTabsAtom = atom<readonly string[]>([]);

/** The tabs of the window. Whatever changes them, each file stays under its tab. */
export const workspaceAtom = atom(
	(get) => get(keptWorkspaceAtom),
	(get, set, workspace: Workspace) => {
		const before = get(keptWorkspaceAtom);

		// told what it already is, nothing changed: who reads the tabs is not woken, as
		// a press on a terminal would do with a tab in a bar
		if (workspace === before) return;

		const recent = get(recentTabsAtom);
		// the tab on show was closed: the one used before it is the one to go to
		const next = closedTo(
			before,
			nestTabs(settleDocks(before, workspace)),
			recent,
		);

		set(keptWorkspaceAtom, next);
		set(recentTabsAtom, recentAfter(recent, next));
	},
);

/** The pane that takes the keyboard. */
export const activePaneAtom = atom((get) => activePane(get(workspaceAtom)));

/** Whether the rail of tabs shows their names, or only their icons; remembered. */
export const tabRailWideAtom = atomWithStorage('vektora.tab-rail', true);

/** The tab or the group whose name is being written, in place. */
export const renamingAtom = atom<string | null>(null);

/** The group whose name and colour are being chosen, just made; nothing for none. */
export const editingGroupAtom = atom<string | null>(null);

/** Where the tabs are, from what the settings say. */
export const readTabsLayout = (tabs: unknown): TabsLayout =>
	tabs === 'side' || tabs === 'top' ? tabs : 'rail';

/** Where the tabs are: icons in a rail, a column at the side, or the title bar. */
export const tabsLayoutAtom = atom((get) =>
	readTabsLayout(get(configAtom)?.window.tabs),
);

const shellsOf = (config: Config | null) =>
	(config?.shells ?? []).filter((shell) => !shell.disabled);

const defaultShellOf = (config: Config | null) => {
	const shells = shellsOf(config);
	const chosen = config?.terminal.defaultShell;

	return shells.find(({ id }) => id === chosen) ?? shells.at(0);
};

/** The shells a new terminal can run. */
export const shellsAtom = atom((get) => shellsOf(get(configAtom)));

/** The shell of a new terminal when none is asked for. */
export const defaultShellAtom = atom((get) =>
	defaultShellOf(get(configAtom)),
);

/** The same as the window of the settings shows them, with what is not applied yet. */
export const draftShellsAtom = atom((get) => shellsOf(get(draftConfigAtom)));

export const draftDefaultShellAtom = atom((get) =>
	defaultShellOf(get(draftConfigAtom)),
);

export const terminalPane = (
	shell: ShellProfile,
	cwd?: string,
	accountId?: string,
): NewPane => ({
	id: crypto.randomUUID(),
	profileId: shell.id,
	cwd,
	kind: 'terminal',
	title: shell.label,
	launch: {
		...(accountId && { accountId }),
		args: shell.args,
		command: shell.command,
		cwd: cwd ?? (shell.cwd || undefined),
		env: shell.env,
	},
});

/**
 * How the tabs of a shell look, as its profile says.
 *
 * @param shell - the profile
 *
 * @returns its colour and its icon, when it has them
 */
const documentPane = (path: string, isPreview: boolean): NewPane => ({
	id: crypto.randomUUID(),
	// git and the tree follow the folder of the file on show
	cwd: path.replace(/[/\\][^/\\]*$/u, '') || undefined,
	document: { isPreview, path },
	kind: 'document',
	launch: { args: [], command: '' },
	title: path.split(/[/\\]/u).findLast(Boolean) ?? path,
});

/** A pane with the client of APIs, with what is open in it. */
const apiPane = (api: ApiOpen, cwd?: string): NewPane => ({
	id: crypto.randomUUID(),
	kind: 'http',
	launch: { args: [], command: '', cwd },
	// a name of its own: what is open in it is told inside
	title: 'API',
	...paneChange({ cwd }, api, {}),
});

/** What is open of a file nobody chose a request of: its first one. */
const firstOf = (path: string): ApiTab => ({
	id: crypto.randomUUID(),
	index: 0,
	kind: 'request',
	// told once the file is read
	name: '',
	path,
});

/** Opens the client of APIs, or goes to it when it is open. Gives its pane. */
export const openClientAtom = atom(
	null,
	(get, set, { isBeside = false }: { isBeside?: boolean } = {}) => {
		const workspace = get(workspaceAtom);
		const open = workspace.tabs
			.flatMap(({ panes }) => panes)
			.find(({ kind }) => kind === 'http');

		if (open) {
			set(workspaceAtom, focusPane(workspace, open.id));

			return open.id;
		}

		const pane = apiPane(NOTHING_OPEN, activePane(workspace)?.cwd);

		set(
			workspaceAtom,
			isBeside && canSplit(workspace)
				? splitTab(workspace, pane)
				: openTab(workspace, pane, { icon: 'send' }),
		);

		return pane.id;
	},
);

/** Records what changed of a pane: its title, its folder, the exit of its process. */
export const updatePaneAtom = atom(
	null,
	(
		get,
		set,
		{
			paneId,
			change,
		}: {
			paneId: string;
			change: Parameters<typeof updatePane>[2];
		},
	) => {
		set(workspaceAtom, updatePane(get(workspaceAtom), paneId, change));
	},
);

/**
 * Opens a file of requests in the client: the request of a line, or of a place, or the
 * text of the whole file.
 */
export const openRequestsAtom = atom(
	null,
	async (
		get,
		set,
		{
			asText = false,
			index,
			isBeside,
			isPreview = false,
			line,
			path,
		}: {
			path: string;
			asText?: boolean;
			/** The place of the request in the file. */
			index?: number;
			isBeside?: boolean;
			isPreview?: boolean;
			/** The line the request has, from 1. */
			line?: number;
		},
	) => {
		const paneId = set(openClientAtom, { isBeside });
		const file = await set(loadApiFileAtom, path);
		const { requests } = parseHttpFile(file.text);
		const at =
			index ??
			(line === undefined
				? 0
				: Math.max(
						requests.findLastIndex(
							({ place }) => place.start < line,
						),
						0,
					));
		const pane = get(workspaceAtom)
			.tabs.flatMap(({ panes }) => panes)
			.find(({ id }) => id === paneId);

		// closed while the file was read
		if (!pane) return undefined;

		const open = openApiTab(pane.api ?? NOTHING_OPEN, {
			...firstOf(path),
			index: at,
			isPreview: isPreview || undefined,
			kind: asText ? 'text' : 'request',
			name: asText ? '' : (requests[at]?.name ?? ''),
		});

		set(updatePaneAtom, {
			paneId,
			change: paneChange(pane, open, get(apiFilesAtom)),
		});

		// the tab it is in: what stays open (a WebSocket) is of its tab
		return open.activeId;
	},
);

/** Opens the run of a file of requests, or of every one of a folder. */
export const openRunAtom = atom(
	null,
	(get, set, { path }: { path: string }) => {
		const paneId = set(openClientAtom, {});
		const pane = get(workspaceAtom)
			.tabs.flatMap(({ panes }) => panes)
			.find(({ id }) => id === paneId);

		if (!pane) return;

		set(updatePaneAtom, {
			paneId,
			change: paneChange(
				pane,
				openApiTab(pane.api ?? NOTHING_OPEN, {
					...firstOf(path),
					index: 0,
					kind: 'run',
					name: '',
				}),
				get(apiFilesAtom),
			),
		});
	},
);

/**
 * The pane a file is seen in: the client of APIs for one of requests.
 *
 * @param path - the file
 *
 * @returns its pane
 */
export const filePane = (path: string): NewPane =>
	viewOf(path) === 'http'
		? apiPane({ tabs: [firstOf(path)] }, documentPane(path, false).cwd)
		: documentPane(path, false);

/** A line of a file to go to. */
export interface RevealedLine {
	line: number;
	path: string;
	/** The last line, when it is several. */
	endLine?: number;
	/** Whether it is only pointed out: the keyboard stays where it is. */
	isQuiet?: boolean;
}

/** A line of a file to go to once the file is on show; nothing when it was gone to. */
export const revealLineAtom = atom<RevealedLine | null>(null);

/**
 * Opens a file in a tab: to look at it (the next look takes its place), to keep it,
 * or beside the pane that has the keyboard.
 */
export const openDocumentAtom = atom(
	null,
	(
		get,
		set,
		{
			from,
			isBeside = false,
			isPreview = false,
			line,
			path,
		}: {
			path: string;
			/** The folder of the tree it was pressed in. */
			from?: string;
			isBeside?: boolean;
			isPreview?: boolean;
			/** The line to go to, from 1. */
			line?: number;
		},
	) => {
		// the client is where a file of requests is seen, and its text too
		if (viewOf(path) === 'http')
			return void set(openRequestsAtom, {
				isBeside,
				isPreview,
				line,
				path,
			});

		const workspace = get(workspaceAtom);

		set(revealLineAtom, line === undefined ? null : { line, path });
		set(
			workspaceAtom,
			isBeside && canSplit(workspace)
				? splitTab(workspace, documentPane(path, false))
				: openDocument(
						workspace,
						documentPane(path, isPreview),
						// under the tab it belongs with, not only the one on show
						ownerFor(
							workspace.tabs,
							workspace.activeTabId,
							path,
							from,
						) ?? null,
					),
		);
	},
);

/**
 * Opens a draft in a new tab: a document that is in no file yet. It gives the pane
 * it opened, for who holds its text.
 */
export const openDraftAtom = atom(
	null,
	(get, set, { extension, name }: { extension: string; name: string }) => {
		const workspace = get(workspaceAtom);
		const from = activePane(workspace);
		const pane: NewPane = {
			...documentPane(draftPath(workspace, name, extension), false),
			// it is saved, by default, where the person was working: the folder
			// its shell told, which is a whole path
			cwd: from?.cwd,
		};

		set(workspaceAtom, openDocument(workspace, pane));

		return pane.id;
	},
);

/** Follows a file that was renamed: the documents that show it, or what it holds. */
export const renameDocumentsAtom = atom(
	null,
	(get, set, { from, to }: { from: string; to: string }) => {
		let workspace = get(workspaceAtom);

		// what was typed in a file of requests goes with it
		set(
			apiFilesAtom,
			Object.fromEntries(
				Object.entries(get(apiFilesAtom)).map(([path, file]) => [
					path === from || path.startsWith(`${from}/`)
						? to + path.slice(from.length)
						: path,
					file,
				]),
			),
		);

		for (const pane of workspace.tabs.flatMap(({ panes }) => panes)) {
			if (pane.api) {
				const api = {
					...pane.api,
					tabs: pane.api.tabs.map((tab) =>
						tab.path === from || tab.path.startsWith(`${from}/`)
							? { ...tab, path: to + tab.path.slice(from.length) }
							: tab,
					),
				};

				workspace = updatePane(
					workspace,
					pane.id,
					paneChange(pane, api, get(apiFilesAtom)),
				);

				continue;
			}

			const path = pane.document?.path;

			if (!pane.document || !path) continue;
			if (path !== from && !path.startsWith(`${from}/`)) continue;

			const moved = to + path.slice(from.length);

			workspace = updatePane(workspace, pane.id, {
				document: { ...pane.document, path: moved },
				title: moved.split('/').findLast(Boolean) ?? moved,
			});
		}

		set(workspaceAtom, workspace);
	},
);

/** What was asked to close while it has changes not saved: the person is asked. */
export const unsavedAtom = atom<Array<{ id: string; kind: 'pane' | 'tab' }>>(
	[],
);

const profileLook = (shell: ShellProfile): TabLook => ({
	color: isTabColor(shell.color) ? shell.color : undefined,
	icon: shell.icon || undefined,
});

/** How a tab opened in a folder looks, by the ones the person kept. */
export const folderLookAtom = atom(
	(get) => (path: string | undefined) =>
		lookOfFolder(get(configOf('folderLooks'))?.folderLooks ?? [], path),
);

/** What is opened in a folder starts with; an account that is gone is not said. */
export const folderStartAtom = atom((get) => (path: string | undefined) => {
	const agents = get(configOf('agents'))?.agents;
	const start = startOfFolder(agents?.starts ?? {}, path);

	return agents?.accounts.some(({ id }) => id === start.account)
		? start
		: { ...start, account: '' };
});

/** Keeps how a tab looks for the folder it is in, or forgets what its folder has. */
export const keepFolderLookAtom = atom(
	null,
	(_get, set, { look, path }: { look?: TabLook; path: string }) =>
		set(updateConfigAtom, (config) => ({
			...config,
			folderLooks: look
				? keepLook(config.folderLooks, {
						avatar: look.avatar ?? '',
						color: look.color ?? '',
						icon: look.icon ?? '',
						name: look.name ?? '',
						path,
					})
				: forgetLook(config.folderLooks, path),
		})),
);

/** Opens a terminal in a new tab: the given shell, or the default one. */
export const openTerminalAtom = atom(
	null,
	(
		get,
		set,
		shell?: ShellProfile,
		cwd?: string,
		look?: TabLook,
		accountId?: string,
	) => {
		const start = get(folderStartAtom)(cwd);
		const profile =
			shell ??
			get(shellsAtom).find(({ id }) => id === start.shell) ??
			get(defaultShellAtom);

		if (!profile) return undefined;

		const pane = terminalPane(profile, cwd, accountId ?? start.account);

		if (cwd) void set(notePlaceAtom, { kind: 'terminal', path: cwd });
		set(
			workspaceAtom,
			openTab(get(workspaceAtom), pane, {
				...profileLook(profile),
				...get(folderLookAtom)(pane.cwd ?? pane.launch.cwd),
				...look,
			}),
		);

		return pane.id;
	},
);

/**
 * A pane that was kept, as it opens again: its file, or a new shell in its folder.
 *
 * @param shells - the profiles there are
 * @param fallback - the one to use when its own is gone
 * @param pane - what was kept of it
 *
 * @returns the pane; nothing when no shell is left to run
 */
export const restoredPane = (
	shells: readonly ShellProfile[],
	fallback: ShellProfile | undefined,
	{
		accountId,
		profileId,
		api,
		cwd,
		file,
		query,
		regex,
		title,
		url,
	}: SavedTab['panes'][number],
): NewPane | undefined => {
	if (api) return apiPane(api, cwd);
	// the client took the place of the pane of one file
	if (file && viewOf(file) === 'http')
		return apiPane({ tabs: [firstOf(file)] }, cwd);
	if (file) return documentPane(file, false);
	if (query)
		return {
			id: crypto.randomUUID(),
			cwd,
			kind: 'query',
			launch: { args: [], command: '' },
			query,
			title,
		};
	if (regex)
		return {
			id: crypto.randomUUID(),
			kind: 'regex',
			launch: { args: [], command: '' },
			regex,
			title,
		};
	if (url)
		return {
			id: crypto.randomUUID(),
			cwd,
			kind: 'browser',
			launch: { args: [], command: '' },
			title,
			url,
		};

	const shell = shells.find(({ id }) => id === profileId) ?? fallback;

	return shell && terminalPane(shell, cwd, accountId);
};

/** The id each tab of the last run has now, by the one it had: the bars name them. */
export const restoredIdsAtom = atom<ReadonlyMap<string, string>>(new Map());

/** Whether the tabs of the last run were looked for: only then are they kept. */
export const sessionReadyAtom = atom(false);

/**
 * Opens what the window starts on: the terminals of the last run, when the settings
 * ask for them and there are some. With none it stays empty, on its home view.
 */
export const openFirstTerminalAtom = atom(
	null,
	async (get, set, given?: { session: unknown }) => {
		if (get(sessionReadyAtom)) return;

		const wantsLast = get(configAtom)?.window.restoreTabs !== false;
		// a window opened again by the core is handed its session; the main one asks
		const kept =
			given?.session ??
			(wantsLast
				? await ipc()
						.sessionLoad()
						.catch(() => null)
				: null);
		const session = readSession(kept);

		// something opened meanwhile: the window is not empty any more
		if (get(sessionReadyAtom) || get(workspaceAtom).tabs.length > 0) {
			set(sessionReadyAtom, true);

			return;
		}

		const shells = get(shellsAtom);
		const fallback = get(defaultShellAtom);
		/** The id each tab has now, by the one it had. */
		const ids = new Map<string, string>();
		const opened = (session?.tabs ?? []).flatMap((saved): Tab[] => {
			const panes = saved.panes.flatMap(
				(pane) => restoredPane(shells, fallback, pane) ?? [],
			);

			if (panes.length === 0) return [];
			if (saved.id) ids.set(saved.id, panes[0].id);

			return [
				{
					activePaneId: panes[0].id,
					...(saved.dock && { dock: saved.dock }),
					groupId: saved.groupId,
					id: panes[0].id,
					parentId: saved.parentId,
					avatar: saved.avatar,
					color: saved.color,
					icon: saved.icon,
					isStarred: saved.isStarred,
					name: saved.name,
					panes,
					// only when every pane came back: the places are theirs
					layout:
						panes.length === saved.panes.length
							? layoutFrom(saved.layout, panes)
							: undefined,
				},
			];
		});

		// one whose tab did not come back is loose
		const tabs = opened.map((tab) =>
			tab.parentId ? { ...tab, parentId: ids.get(tab.parentId) } : tab,
		);

		if (tabs.length > 0) {
			const used = new Set(tabs.map(({ groupId }) => groupId));

			set(workspaceAtom, {
				activeTabId: (tabs[session?.active ?? 0] ?? tabs[0]).id,
				tabs,
				groups: (session?.groups ?? []).filter(({ id }) =>
					used.has(id),
				),
			});
		}

		set(followTabsAtom, ids);
		set(restoredIdsAtom, ids);
		// with nothing to open again the window stays on its home view
		set(sessionReadyAtom, true);
	},
);

/** Whether the window has tabs: all that some of the app needs to know of them. */
export const hasTabsAtom = atom((get) => get(workspaceAtom).tabs.length > 0);

/** What the file of the session says, as it was last written by this window. */
let lastKept: string | undefined;

/** The save that goes on: the next one waits for it, so that the last said is the last kept. */
let keeping: Promise<unknown> = Promise.resolve();

/** Keeps the tabs for the next run. */
export const keepSessionAtom = atom(null, (get) => {
	if (!get(sessionReadyAtom)) return;
	if (get(configAtom)?.window.restoreTabs === false) return;

	const session = saveSession(get(workspaceAtom));
	const written = JSON.stringify(session);

	// most of what changes in a tab (what a program prints, where the keyboard is) is
	// not kept: the file is written only when what it would say is something else
	if (written === lastKept) return;

	lastKept = written;
	keeping = keeping
		.then(() => ipc().sessionSave(session))
		.catch(() => {
			// not kept: the next change tries again
			if (lastKept === written) lastKept = undefined;
		});
});

/** Opens a terminal beside the current pane. */
export const splitTerminalAtom = atom(
	null,
	(get, set, shell?: ShellProfile, edge: Edge = 'right') => {
		const profile = shell ?? get(defaultShellAtom);

		if (profile)
			set(
				workspaceAtom,
				splitTab(
					get(workspaceAtom),
					// beside a pane, in its folder and with its account
					terminalPane(
						profile,
						get(activePaneAtom)?.cwd,
						get(activePaneAtom)?.launch.accountId,
					),
					edge,
				),
			);
	},
);

/** Starts again a terminal whose process ended, where it is. */
export const restartPaneAtom = atom(null, (get, set, paneId: string) => {
	const before = get(workspaceAtom);
	const now = restartPane(before, paneId, crypto.randomUUID());

	if (now === before) return;

	set(workspaceAtom, now);
	disposeSession(paneId);
});

/** The shell that takes the place of an agent: the default one, in its folder. */
const shellFor = (pane: Pane, profile: ShellProfile) =>
	terminalPane(
		profile,
		pane.cwd ?? pane.launch.cwd,
		pane.launch.accountId,
	);

/** A shell that is started and not seen yet, for the agent it waits behind to end. */
export interface SpareShell {
	/** The pane of the agent. */
	behind: string;
	pane: NewPane;
}

/**
 * The shell that waits, one for the window. A shell takes a while to start, more with a
 * profile of its own: that is not waited for once an agent ends.
 */
export const spareShellAtom = atom<SpareShell | null>(null);

const isSameLaunch = (one: NewPane, other: NewPane) =>
	JSON.stringify(one.launch) === JSON.stringify(other.launch);

/** Ends the shell that waits, when no agent is going to leave its place to it. */
export const dropSpareShellAtom = atom(null, (get, set) => {
	const spare = get(spareShellAtom);

	if (!spare) return;

	set(spareShellAtom, null);
	disposeSession(spare.pane.id);
});

/**
 * The terminals an agent took the place of, by the pane of the agent. They go on out of
 * sight, and come back as they were once it ends.
 */
export const keptShellsAtom = atom<Readonly<Record<string, Pane>>>({});

/** Ends the shells that waited behind an agent whose pane is gone. */
export const dropKeptShellsAtom = atom(null, (get, set) => {
	const known = new Set(
		get(workspaceAtom).tabs.flatMap(({ panes }) =>
			panes.map(({ id }) => id),
		),
	);
	const kept = Object.entries(get(keptShellsAtom));
	const left = kept.filter(([behind]) => !known.has(behind));

	if (left.length === 0) return;

	set(
		keptShellsAtom,
		Object.fromEntries(kept.filter(([behind]) => known.has(behind))),
	);
	for (const [, { id }] of left) disposeSession(id);
});

/**
 * Lets go of what a pane holds: its terminal, and the agent the core follows for it.
 *
 * @param pane - the pane being closed
 */
const release = (pane: Pane) => {
	disposeSession(pane.id);
	disposePage(pane.id);
	endNotebookOf(pane);
	endRunsOf(pane);
	// its session, with what it had open in the database
	if (pane.query)
		void ipc()
			.data.close(pane.query.connectionId, pane.id)
			.catch(() => undefined);
	if (pane.agent)
		void ipc()
			.agentEnd(pane.agent.id)
			.catch(() => undefined);
};

/**
 * Puts an agent in the place of a pane of a tab. A terminal waits behind it, for when it
 * ends; an agent, or a terminal in which Claude runs, ends.
 */
export const agentInPlaceAtom = atom(
	null,
	(
		get,
		set,
		{
			agent,
			isEnded,
			paneId,
		}: { agent: NewPane; isEnded: boolean; paneId: string },
	) => {
		const before = get(workspaceAtom);
		const pane = before.tabs
			.flatMap(({ panes }) => panes)
			.find(({ id }) => id === paneId);
		const now = agentInPlace(before, paneId, agent);

		if (!pane || now === before) return false;

		// the shell behind the one that goes is now behind the one that comes
		const { [paneId]: behind, ...others } = get(keptShellsAtom);
		const shell = isEnded || pane.kind !== 'terminal' ? behind : pane;

		set(
			keptShellsAtom,
			shell ? { ...others, [agent.id]: shell } : others,
		);
		set(workspaceAtom, now);
		if (shell !== pane) release(pane);

		return true;
	},
);

/** Has a shell wait behind an agent; the one there is serves when it is as it would be. */
export const prepareShellAtom = atom(null, (get, set, paneId: string) => {
	const pane = get(workspaceAtom)
		.tabs.flatMap(({ panes }) => panes)
		.find(({ id }) => id === paneId);
	const profile = get(defaultShellAtom);

	if (pane?.kind !== 'agent' || !profile) return;
	// it has the one it took the place of
	if (get(keptShellsAtom)[paneId]) return;

	const wanted = shellFor(pane, profile);
	const spare = get(spareShellAtom);

	if (
		spare &&
		isSameLaunch(spare.pane, wanted) &&
		getSession(spare.pane.id)?.pty !== undefined
	) {
		if (spare.behind !== paneId)
			set(spareShellAtom, { ...spare, behind: paneId });

		return;
	}

	set(dropSpareShellAtom);
	set(spareShellAtom, { behind: paneId, pane: wanted });
});

/**
 * Leaves the default shell where an agent ended, in its folder: the one that waited, when
 * it is that one.
 *
 * @returns whether it was left: with no shell to open, or a pane of no agent, it is not
 */
export const shellAfterAgentAtom = atom(null, (get, set, paneId: string) => {
	const before = get(workspaceAtom);
	const pane = before.tabs
		.flatMap(({ panes }) => panes)
		.find(({ id }) => id === paneId);
	const { [paneId]: kept, ...others } = get(keptShellsAtom);

	// the one it took the place of comes back, with all that was in it
	if (pane && kept && getSession(kept.id)?.pty !== undefined) {
		set(keptShellsAtom, others);
		set(workspaceAtom, shellInPlace(before, paneId, kept));
		disposeSession(paneId);

		return true;
	}

	const profile = get(defaultShellAtom);

	if (!pane || !profile || get(configAtom)?.agents.shellAfterExit === false)
		return false;

	const wanted = shellFor(pane, profile);
	const spare = get(spareShellAtom);
	const isReady =
		spare !== null &&
		isSameLaunch(spare.pane, wanted) &&
		getSession(spare.pane.id)?.pty !== undefined;
	const now = shellInPlace(before, paneId, isReady ? spare.pane : wanted);

	if (now === before) return false;
	// it is a terminal as any other from now on
	if (isReady) set(spareShellAtom, null);

	set(workspaceAtom, now);
	disposeSession(paneId);

	return true;
});

/** Gives a pane a tab of its own; none given, the current one. */
export const popPaneAtom = atom(null, (get, set, paneId?: string) => {
	const id = paneId ?? get(activePaneAtom)?.id;

	if (id) set(workspaceAtom, popPane(get(workspaceAtom), id));
});

/** Moves the current pane to an edge of its tab. */
export const sendPaneAtom = atom(null, (get, set, edge: Edge) => {
	const id = get(activePaneAtom)?.id;

	if (id) set(workspaceAtom, sendPane(get(workspaceAtom), id, edge));
});

/** How long a terminal has to stay at work to count as working, in milliseconds. */
const BUSY_AGAIN = 350;

/** What is asked before something that runs is closed: the first one is on show. */
export const closeQuestionsAtom = atom<CloseQuestion[]>([]);

/**
 * The panes of this window whose terminal runs something besides its shell, as the
 * core sees them now.
 *
 * @returns their ids; none when the core cannot tell
 */
const busyPanes = async (closing: readonly Pane[]) => {
	try {
		// only the terminals that would close matter: another one at work does not
		// make closing this one wait
		const own = new Set(
			closing.flatMap(({ id }) => getSession(id)?.pty ?? []),
		);

		if (own.size === 0) return new Set(runningNotebooks());

		const first = (await ipc().sessionsBusy()).filter((ptyId) =>
			own.has(ptyId),
		);

		if (first.length === 0) return new Set(runningNotebooks());

		// what a shell runs to draw its prompt lasts an instant: only what is
		// still there a moment later is work
		await new Promise((resolve) => setTimeout(resolve, BUSY_AGAIN));

		const still = new Set(await ipc().sessionsBusy());

		return new Set([
			...runningNotebooks(),
			...first
				.filter((ptyId) => still.has(ptyId))
				.flatMap((ptyId) => paneOfPty(ptyId) ?? []),
		]);
	} catch {
		return new Set(runningNotebooks());
	}
};

/**
 * Remembers the folder a terminal was left in, to open it again. What a terminal prints
 * can name any folder: one of another machine is not kept.
 *
 * @param set - writes the stores
 * @param pane - the pane that closes
 */
const noteFolder = (set: Setter, pane: Pane) => {
	if (pane.kind === 'terminal')
		void set(notePlaceAtom, {
			path: localFolder(pane.cwd ?? pane.launch.cwd),
		});
};

/**
 * Closes a pane and ends what runs in it, asking nothing.
 *
 * @param get - reads the stores
 * @param set - writes them
 * @param id - the pane
 */
const endPane = (get: Getter, set: Setter, id: string) => {
	const pane = get(workspaceAtom)
		.tabs.flatMap(({ panes }) => panes)
		.find((other) => other.id === id);

	const tab = get(workspaceAtom).tabs.find(({ panes }) =>
		panes.some((other) => other.id === id),
	);

	// the last pane takes its tab with it
	if (tab?.panes.length === 1) set(rememberTabAtom, tab);
	if (pane) {
		noteFolder(set, pane);
		release(pane);
	} else disposeSession(id);
	set(workspaceAtom, closePane(get(workspaceAtom), id));
};

/**
 * Closes a tab and ends what runs in its panes, asking nothing.
 *
 * @param get - reads the stores
 * @param set - writes them
 * @param tabId - the tab
 */
const endTab = (get: Getter, set: Setter, tabId: string) => {
	const tab = get(workspaceAtom).tabs.find(({ id }) => id === tabId);

	if (tab) set(rememberTabAtom, tab);
	for (const pane of tab?.panes ?? []) {
		noteFolder(set, pane);
		release(pane);
	}
	set(workspaceAtom, closeTab(get(workspaceAtom), tabId));
};

/** The answer to a question about closing: it closes for good, or it is dropped. */
export const answerCloseAtom = atom(
	null,
	(get, set, question: CloseQuestion, isSure: boolean) => {
		set(
			closeQuestionsAtom,
			get(closeQuestionsAtom).filter((other) => other !== question),
		);
		if (!isSure) return;

		if (question.kind === 'pane' && question.id)
			endPane(get, set, question.id);
		if (question.kind === 'tab' && question.id)
			endTab(get, set, question.id);
		if (question.kind === 'tabs')
			for (const id of question.ids ?? []) endTab(get, set, id);
		if (question.kind === 'window') {
			// what is open is kept first: the next run opens on it
			set(keepSessionAtom);
			// and so are the settings that still wait to be written
			void configSaved().finally(() => ipc().window.destroy());
		}
	},
);

/**
 * Asks before closing what runs something, or closes it: a pane, a tab or the
 * window. The answer comes back through `answerCloseAtom`.
 */
const guardCloseAtom = atom(
	null,
	async (
		get,
		set,
		{
			id,
			ids,
			kind,
			panes: closing,
		}: {
			id?: string;
			ids?: string[];
			kind: CloseQuestion['kind'];
			panes: Pane[];
		},
	) => {
		const mode = confirmCloseOf(get(configAtom)?.window.confirmClose);
		// what runs in the shell behind an agent would be cut short with it
		const kept = get(keptShellsAtom);
		const panes = closing.flatMap((pane) =>
			kept[pane.id] ? [pane, kept[pane.id]] : [pane],
		);
		const question: CloseQuestion = {
			id,
			ids,
			kind,
			tabs: get(workspaceAtom).tabs.length,
			running:
				mode === 'never'
					? []
					: runningIn(
							panes,
							new Set([
								...(await busyPanes(panes)),
								// a collection of requests that is being sent
								...panes.filter(hasRuns).map((pane) => pane.id),
							]),
						),
			// a pane and a tab ask of theirs by `unsavedAtom`, before they get here
			unsaved:
				kind === 'window'
					? panes
							.filter(({ isDirty }) => isDirty)
							.map((pane) => pane.id)
					: [],
		};

		if (asksBeforeClosing(question, mode))
			set(closeQuestionsAtom, [...get(closeQuestionsAtom), question]);
		else set(answerCloseAtom, question, true);
	},
);

/** The window was asked to close: it asks first when something would be cut short. */
export const closeWindowAtom = atom(null, (get, set) => {
	// a question already on show is not asked twice
	if (get(closeQuestionsAtom).some(({ kind }) => kind === 'window')) return;

	void set(guardCloseAtom, {
		kind: 'window',
		panes: get(workspaceAtom).tabs.flatMap(({ panes }) => panes),
	});
});

/**
 * Whether closing a pane may cut something short: a process, a cell of a notebook, or a
 * collection of requests.
 */
const mayRun = (pane: Pane) =>
	runningNotebooks().has(pane.id) ||
	hasRuns(pane) ||
	((pane.kind === 'agent' || pane.kind === 'terminal') &&
		pane.exitCode === undefined);

/** Opens a pane in a tab of its own: what an agent starts in. */
export const openPaneAtom = atom(
	null,
	(get, set, pane: NewPane, look?: TabLook) => {
		set(
			workspaceAtom,
			openTab(get(workspaceAtom), pane, {
				...look,
				...(pane.kind === 'agent' &&
					get(folderLookAtom)(pane.cwd ?? pane.launch.cwd)),
			}),
		);
	},
);

/**
 * Opens a pane in a tab of its own without going to it: what a flow starts its
 * agents in, in a group of tabs named after it.
 */
export const openPaneBehindAtom = atom(
	null,
	(
		get,
		set,
		pane: NewPane,
		group: Pick<TabGroup, 'color' | 'id' | 'name'>,
	) => {
		const before = get(workspaceAtom);
		const groups = before.groups.some(({ id }) => id === group.id)
			? before.groups
			: [...before.groups, { ...group, collapsed: false }];
		const opened = openTab({ ...before, groups }, pane, {
			groupId: group.id,
		});

		set(workspaceAtom, {
			...opened,
			activeTabId: before.activeTabId ?? opened.activeTabId,
		});
	},
);

/** Closes a pane and ends what runs in it; none given, the current one. */
export const closePaneAtom = atom(
	null,
	(get, set, paneId?: string, isForced = false) => {
		const id = paneId ?? get(activePaneAtom)?.id;

		if (!id) return;

		const pane = get(workspaceAtom)
			.tabs.flatMap(({ panes }) => panes)
			.find((other) => other.id === id);

		// changes not saved are not thrown away unasked
		if (pane?.isDirty && !isForced) {
			set(unsavedAtom, [...get(unsavedAtom), { id, kind: 'pane' }]);

			return;
		}

		// nor is what runs cut short unasked
		if (pane && mayRun(pane) && !isForced) {
			void set(guardCloseAtom, { id, kind: 'pane', panes: [pane] });

			return;
		}

		endPane(get, set, id);
	},
);

/** The files that are open in some pane, by their paths in lower case. */
export const openPathsAtom = atom<ReadonlySet<string>>(
	(get) =>
		new Set(
			get(workspaceAtom).tabs.flatMap(({ panes }) =>
				panes.flatMap(({ document }) =>
					document ? [tidyPath(document.path).toLowerCase()] : [],
				),
			),
		),
);

/** Closes a file wherever it is open; what is not saved in it is asked about. */
export const closeDocumentAtom = atom(null, (get, set, path: string) => {
	const wanted = tidyPath(path).toLowerCase();
	const panes = get(workspaceAtom).tabs.flatMap((tab) => tab.panes);

	for (const { id, document } of panes)
		if (document && tidyPath(document.path).toLowerCase() === wanted)
			set(closePaneAtom, id);
});

/** Closes a tab and ends what runs in its panes. */
export const closeTabAtom = atom(
	null,
	(get, set, tabId: string, isForced = false) => {
		const tab = get(workspaceAtom).tabs.find(({ id }) => id === tabId);

		if (tab?.panes.some(({ isDirty }) => isDirty) && !isForced) {
			set(unsavedAtom, [...get(unsavedAtom), { id: tabId, kind: 'tab' }]);

			return;
		}

		if (tab?.panes.some(mayRun) && !isForced) {
			void set(guardCloseAtom, {
				id: tabId,
				kind: 'tab',
				panes: tab.panes,
			});

			return;
		}

		endTab(get, set, tabId);
	},
);

/**
 * Closes several tabs at once. The ones with changes that are not saved ask each for
 * theirs; of the rest, what would be cut short is asked about once, for all of them.
 */
const closeTabsAtom = atom(null, (get, set, tabs: readonly Tab[]) => {
	const asked = tabs.filter(
		({ panes }) =>
			panes.some(mayRun) && !panes.some(({ isDirty }) => isDirty),
	);

	for (const tab of tabs)
		if (!asked.includes(tab) || asked.length === 1)
			set(closeTabAtom, tab.id);

	if (asked.length > 1)
		void set(guardCloseAtom, {
			ids: asked.map(({ id }) => id),
			kind: 'tabs',
			panes: asked.flatMap(({ panes }) => panes),
		});
});

/** Closes every tab but one. */
export const closeOtherTabsAtom = atom(null, (get, set, tabId: string) => {
	set(closeTabsAtom, otherTabs(get(workspaceAtom), tabId));
});

/** Closes the tabs of a group. */
export const closeGroupAtom = atom(null, (get, set, groupId: string) => {
	set(
		closeTabsAtom,
		get(workspaceAtom).tabs.filter((tab) => tab.groupId === groupId),
	);
});

/** Goes to the next tab (1) or the one before (-1). */
export const cycleTabAtom = atom(null, (get, set, step: number) => {
	set(workspaceAtom, cycleTab(get(workspaceAtom), step));
});

/** Gives a pane the keyboard. */
export const focusPaneAtom = atom(null, (get, set, paneId: string) => {
	set(workspaceAtom, focusPane(get(workspaceAtom), paneId));
});

/** Goes to a tab: the pane that had the keyboard in it takes it again. */
export const focusTabAtom = atom(null, (get, set, tabId: string) => {
	const tab = get(workspaceAtom).tabs.find(({ id }) => id === tabId);

	if (tab) set(focusPaneAtom, tab.activePaneId);
});

/**
 * Asks the system where the process of a pane is. A shell that says it itself is
 * not asked about.
 */
export const refreshCwdAtom = atom(null, async (get, set, paneId: string) => {
	const session = getSession(paneId);

	if (!session || session.tellsFolder || session.pty === undefined) return;

	const cwd = await ipc()
		.ptyCwd(session.pty)
		.catch(() => null);
	const pane = get(workspaceAtom)
		.tabs.flatMap(({ panes }) => panes)
		.find(({ id }) => id === paneId);

	if (localFolder(cwd ?? undefined) && cwd && pane && pane.cwd !== cwd)
		set(updatePaneAtom, { paneId, change: { cwd } });
});

/** Changes the name, the colour or the icon of a tab. */
export const styleTabAtom = atom(
	null,
	(
		get,
		set,
		{
			tabId,
			look,
		}: {
			tabId: string;
			look: Parameters<typeof styleTab>[2];
		},
	) => {
		set(workspaceAtom, styleTab(get(workspaceAtom), tabId, look));
	},
);

/** A folder over everything else: a look kept for it would be the one of every tab. */
const isDrive = (path: string) => /^(?:[a-z]:)?[/\\]*$/iu.test(path);

/**
 * Changes how a tab looks because the person said so. When the settings ask for it, what
 * they changed is kept for the folder of the tab too, over what the folder already had.
 */
export const dressTabAtom = atom(
	null,
	async (
		get,
		set,
		{
			tabId,
			look,
		}: {
			tabId: string;
			look: Partial<Pick<TabLook, 'avatar' | 'color' | 'icon' | 'name'>>;
		},
	) => {
		set(styleTabAtom, { look, tabId });

		if (!get(configAtom)?.window.keepTabLook) return;

		const tab = get(workspaceAtom).tabs.find(({ id }) => id === tabId);
		const pane = tab && namingPane(tab);
		const path = pane && localFolder(pane.cwd ?? pane.launch.cwd);

		if (
			!path ||
			(pane.kind !== 'terminal' && pane.kind !== 'agent') ||
			isDrive(path) ||
			(await isHomeFolder(path))
		)
			return;

		const next = {
			...get(folderLookAtom)(path),
			...look,
			// as the tab took it: with no blanks around it
			...('name' in look && { name: tab.name }),
		};
		const { avatar, color, icon, name } = next;
		const others = forgetLook(get(configAtom)?.folderLooks ?? [], path);
		// one with nothing in it is kept only to take away what a folder over it says
		const isKept =
			[avatar, color, icon, name].some(Boolean) ||
			Object.keys(lookOfFolder(others, path)).length > 0;

		await set(keepFolderLookAtom, {
			look: isKept ? next : undefined,
			path,
		});
	},
);

/** Leaves a star on some tabs, and on no other. */
export const setStarsAtom = atom(null, (get, set, tabIds: readonly string[]) =>
	set(workspaceAtom, setStars(get(workspaceAtom), tabIds)),
);

/** Gives a tab its star, or takes it; none given, the current one. */
export const starTabAtom = atom(null, (get, set, tabId?: string) => {
	const workspace = get(workspaceAtom);
	const id = tabId ?? workspace.activeTabId;
	const tab = workspace.tabs.find((other) => other.id === id);

	if (tab)
		set(styleTabAtom, {
			look: { isStarred: tab.isStarred ? undefined : true },
			tabId: tab.id,
		});
});

/** Makes a pane fill its tab, or not any more; none given, the current one. */
export const zoomPaneAtom = atom(null, (get, set, paneId?: string) => {
	const id = paneId ?? get(activePaneAtom)?.id;

	if (id) set(workspaceAtom, zoomPane(get(workspaceAtom), id));
});

/** Moves a tab one place. */
export const shiftTabAtom = atom(
	null,
	(get, set, { tabId, step }: { tabId: string; step: -1 | 1 }) => {
		set(workspaceAtom, shiftTab(get(workspaceAtom), tabId, step));
	},
);

/** Takes a file out from under its tab. */
export const freeTabAtom = atom(null, (get, set, tabId: string) => {
	set(workspaceAtom, freeTab(get(workspaceAtom), tabId));
});

/** Folds the files under a tab away, or shows them. */
export const foldTabAtom = atom(null, (get, set, tabId: string) => {
	set(workspaceAtom, foldTab(get(workspaceAtom), tabId));
});

/** Closes the files under a tab; the ones with changes are asked about. */
export const closeFilesAtom = atom(null, (get, set, tabId: string) => {
	for (const tab of get(workspaceAtom).tabs)
		if (tab.parentId === tabId) set(closeTabAtom, tab.id);
});

/** Puts a tab in a group, or takes it out of its group. */
export const assignTabAtom = atom(
	null,
	(get, set, { groupId, tabId }: { groupId?: string; tabId: string }) => {
		set(workspaceAtom, assignTab(get(workspaceAtom), tabId, groupId));
	},
);

/** Starts a group with a tab, and has the person name it. */
export const groupTabAtom = atom(
	null,
	(get, set, { tabId, name }: { tabId: string; name: string }) => {
		const workspace = get(workspaceAtom);
		const group = newGroup(workspace, name);

		set(workspaceAtom, groupTab(workspace, tabId, group));
		set(editingGroupAtom, group.id);
	},
);

/** Changes a group: its name, its colour, whether it is folded. */
export const updateGroupAtom = atom(
	null,
	(
		get,
		set,
		{
			groupId,
			change,
		}: { groupId: string; change: Partial<Omit<TabGroup, 'id'>> },
	) => {
		set(workspaceAtom, updateGroup(get(workspaceAtom), groupId, change));
	},
);

/**
 * Gives each tab of a group a colour of its own, by chance.
 *
 * @returns what puts back the ones they had
 */
export const mixGroupColorsAtom = atom(null, (get, set, groupId: string) => {
	const before = new Map(
		get(workspaceAtom)
			.tabs.filter((tab) => tab.groupId === groupId)
			.map(({ color, id }) => [id, color]),
	);
	const paint = (colors: ReadonlyMap<string, TabColor | undefined>) =>
		set(workspaceAtom, {
			...get(workspaceAtom),
			tabs: get(workspaceAtom).tabs.map((tab) =>
				colors.has(tab.id)
					? { ...tab, color: colors.get(tab.id) }
					: tab,
			),
		});
	const colors = mixColors(before.size);

	paint(new Map([...before.keys()].map((id, at) => [id, colors[at]])));

	return () => paint(before);
});

/** Takes a group apart; its tabs stay. */
export const ungroupAtom = atom(null, (get, set, groupId: string) => {
	set(workspaceAtom, ungroup(get(workspaceAtom), groupId));
});

/** Opens another terminal like the one of a tab, in the same folder and group. */
export const duplicateTabAtom = atom(null, (get, set, tabId: string) => {
	const tab = get(workspaceAtom).tabs.find(({ id }) => id === tabId);
	const pane = tab?.panes.find(({ id }) => id === tab.activePaneId);
	const shell =
		get(shellsAtom).find(({ id }) => id === pane?.profileId) ??
		get(defaultShellAtom);

	if (!tab || !pane || pane.kind !== 'terminal' || !shell) return;

	set(
		workspaceAtom,
		openTab(
			get(workspaceAtom),
			terminalPane(shell, pane.cwd, pane.launch.accountId),
			{
				groupId: tab.groupId,
				avatar: tab.avatar,
				color: tab.color,
				icon: tab.icon,
			},
		),
	);
});
