import { keptRegex, readRegex, type RegexWork } from '../regex/regex.model.ts';
import { type Side, SIDES } from '../../layout/layout.model.ts';
import {
	type ApiOpen,
	keptTabs,
	NOTHING_OPEN,
	readOpen,
} from '../api/client/api-tabs.model.ts';
import { localFolder } from '../terminal/cwd.model.ts';
import {
	type Edge,
	insertLeaf,
	type Layout,
	leaves,
	mapLeaves,
	moveLeaf,
	type PaneLayout,
	readLayout,
	removeLeaf,
	rowOf,
	sendLeaf,
	type Zone,
} from './pane-layout.model.ts';

/*
 * The tabs of the window and the panes inside them, as plain data. Every change is a
 * function from one state to the next: the store only applies them.
 */

/** What a pane runs. */
export interface Launch {
	/** The account of Claude its programs run with; the main one when none is named. */
	accountId?: string;
	args: string[];
	command: string;
	cwd?: string;
	env?: Record<string, string>;
}

/** Whether a value is an address of the web. */
const isWebUrl = (value: unknown): value is string =>
	typeof value === 'string' && /^https?:\/\/./iu.test(value);

export type PaneKind =
	| 'agent'
	| 'diff'
	| 'document'
	| 'flow'
	| 'history'
	| 'http'
	| 'merge'
	| 'browser'
	| 'proposal'
	| 'query'
	| 'regex'
	| 'terminal';

/** The file a document pane shows. */
export interface PaneDocument {
	/** Whether it is a look at the file: the next file looked at takes its pane. */
	isPreview: boolean;
	path: string;
}

/** Where a document that is in no file yet says it is. */
export const DRAFT_ROOT = 'untitled:/';

/**
 * Whether a document is a draft: something written that is in no file yet.
 *
 * @param path - the path of the document
 *
 * @returns whether it is one
 */
export const isDraft = (path: string) => path.startsWith(DRAFT_ROOT);

/**
 * What is open in the client of APIs that can be opened again: a draft cannot.
 *
 * @param pane - the pane of the client
 *
 * @returns what is kept of it
 */
export const keptApi = ({ api = NOTHING_OPEN }: Pick<Pane, 'api'>) =>
	keptTabs(api, (path) => !isDraft(path));

/** What an editor of a database has: where it is run, and what was written. */
export interface PaneQuery {
	connectionId: string;
	text: string;
	/** The database its names are of, when it was opened from one. */
	database?: string;
	/** Whether it is run as soon as it is on show; never when it is opened again. */
	runsOnOpen?: boolean;
}

/** The longest script that is kept with the session. */
const QUERY_MAX = 100_000;

const keptQuery = ({ connectionId, database, text }: PaneQuery): PaneQuery => ({
	connectionId,
	...(database && { database }),
	text: text.slice(0, QUERY_MAX),
});

/** The agent a pane runs, when it runs one. */
export interface PaneAgent {
	harnessId: string;
	id: string;
	providerId: string;
	/** Whether the tool tells what it is doing. */
	reportsState: boolean;
}

export interface Pane {
	/** The flow it shows, for the view of one. */
	flowId?: string;
	id: string;
	/** The shell profile it was opened from: what opens it again in the next run. */
	profileId?: string;
	kind: PaneKind;
	launch: Launch;
	/** The name on its tab. */
	title: string;
	agent?: PaneAgent;
	/** What is open in it, for the client of APIs. */
	api?: ApiOpen;
	/** The folder its process is in, when the shell or the system tells. */
	cwd?: string;
	/** The exit code of its process, once it ended. */
	/** The file it shows, for a document; the one of the request on show, for the client. */
	document?: PaneDocument;
	exitCode?: number | null;
	/** Whether its document has changes that are not saved. */
	isDirty?: boolean;
	/** What it has, for an editor of a database. */
	query?: PaneQuery;
	/** What it has, for one that tries expressions. */
	regex?: RegexWork;
	/** Where it is, for a page of the web; empty for one that is nowhere yet. */
	url?: string;
}

/** The colours a tab or a group can take: the accents of the kit. */
export const TAB_COLORS = [
	'blue',
	'purple',
	'pink',
	'orange',
	'green',
	'graphite',
] as const;

/** An accent of the kit, by name. */
export type AccentColor = (typeof TAB_COLORS)[number];

/** An accent, or any colour the person chose, as `#rrggbb`. */
export type TabColor = AccentColor | `#${string}`;

/**
 * Whether a value is a colour of tabs: an accent, or six digits and nothing more
 * (it is written into a style as it is).
 *
 * @param value - what a file or a profile gives
 *
 * @returns true when it is one
 */
export const isTabColor = (value: unknown): value is TabColor =>
	TAB_COLORS.includes(value as AccentColor) ||
	(typeof value === 'string' && /^#[\da-f]{6}$/u.test(value));

/** A tab: one pane, or two side by side. */
export interface Tab {
	activePaneId: string;
	/**
	 * The avatar its agent is told by, and Claude while the person has it open in it: a
	 * figure, or `auto` for the one its harness tells. Without it, as the settings say.
	 */
	avatar?: string;
	/** The group it belongs to. The tabs of a group are next to each other. */
	groupId?: string;
	id: string;
	/** The tab this one was opened from: a file goes under the tab whose tree had it. */
	parentId?: string;
	/** The pane that fills the tab while the others wait behind it. */
	zoomedPaneId?: string;
	panes: Pane[];
	color?: TabColor;
	/** The bar it was taken to: it stays on show there, and is not among the tabs. */
	dock?: Side;
	/** The name of an icon of the kit, or letters; its kind decides when there is none. */
	icon?: string;
	/** Whether the files opened from it are folded away. */
	isFolded?: boolean;
	/** Whether the person marked it, to find it at a glance. */
	isStarred?: boolean;
	/** How its panes share its space; side by side, in their order, when not said. */
	layout?: PaneLayout;
	/** The name the person gave it; its pane names it when there is none. */
	name?: string;
}

/** A group of tabs, with a name and a colour of its own. */
export interface TabGroup {
	id: string;
	collapsed: boolean;
	color: TabColor;
	name: string;
	/** What it is told by, when the person gave it one: an icon of the kit, or letters. */
	icon?: string;
}

export interface Workspace {
	/** The tab with the keyboard: among the tabs, or in a bar. */
	activeTabId: string | null;
	/** The one on show among the tabs, while the keyboard is in a bar. */
	mainTabId?: string;
	groups: TabGroup[];
	tabs: Tab[];
}

/** The most panes a tab shows at once. */
export const MAX_PANES = 4;

export const EMPTY_WORKSPACE: Workspace = {
	activeTabId: null,
	groups: [],
	tabs: [],
};

export interface NewPane {
	flowId?: string;
	id: string;
	profileId?: string;
	kind: PaneKind;
	launch: Launch;
	title: string;
	agent?: PaneAgent;
	cwd?: string;
	document?: PaneDocument;
	query?: PaneQuery;
	regex?: RegexWork;
	url?: string;
}

/** How a new tab looks, when its profile or its harness says. */
export type TabLook = Partial<
	Pick<Tab, 'avatar' | 'color' | 'groupId' | 'icon' | 'name' | 'parentId'>
>;

/**
 * Drops the groups no tab is in any more.
 *
 * @param workspace - the tabs
 *
 * @returns the tabs, with only the groups in use
 */
const prune = (workspace: Workspace): Workspace => {
	const used = new Set(workspace.tabs.map(({ groupId }) => groupId));
	const groups = workspace.groups.filter(({ id }) => used.has(id));

	return groups.length === workspace.groups.length
		? workspace
		: { ...workspace, groups };
};

/** The tabs that are among the tabs, and not in a bar. */
export const stripTabs = ({ tabs }: Pick<Workspace, 'tabs'>) =>
	tabs.filter(({ dock }) => !dock);

/**
 * The tab on show among the tabs: the one with the keyboard, or the last one that had
 * it while it is in a bar.
 *
 * @param workspace - the tabs
 *
 * @returns the tab; none when there is none among the tabs
 */
export const mainTab = (workspace: Workspace): Tab | undefined => {
	const strip = stripTabs(workspace);

	return (
		strip.find(({ id }) => id === workspace.activeTabId) ??
		strip.find(({ id }) => id === workspace.mainTabId)
	);
};

/** A tab that is under no other one. */
const freed = (tab: Tab): Tab =>
	tab.parentId ? { ...tab, parentId: undefined } : tab;

/**
 * Puts each file right after the tab it was opened from, in its group. One whose tab
 * is gone is a tab like the others, where it was.
 *
 * @param workspace - the tabs
 *
 * @returns the tabs in that order; the same ones when they were so already
 */
export const nestTabs = (workspace: Workspace): Workspace => {
	const { tabs } = workspace;

	if (!tabs.some(({ parentId }) => parentId)) return workspace;

	const heads = new Set(
		tabs.flatMap(({ id, parentId }) => (parentId ? [] : [id])),
	);
	const known = tabs.map((tab) =>
		tab.parentId && !heads.has(tab.parentId) ? freed(tab) : tab,
	);
	const nested = known
		.filter(({ parentId }) => !parentId)
		.flatMap((head) => [
			head,
			...known
				.filter(({ parentId }) => parentId === head.id)
				.map((tab) =>
					tab.groupId === head.groupId
						? tab
						: { ...tab, groupId: head.groupId },
				),
		]);

	return nested.every((tab, index) => tab === tabs[index])
		? workspace
		: prune({ ...workspace, tabs: nested });
};

/**
 * Whether a tab is a file on its own: what can go under another tab.
 *
 * @param tab - the tab
 *
 * @returns whether it is
 */
export const isFile = ({ panes }: Tab) =>
	panes.every(({ kind }) => kind === 'document');

/**
 * The tab a file goes under when it is opened now: the current one, or the one the
 * current file is under. Nothing goes under a file.
 */
const ownerOf = (workspace: Workspace): string | undefined => {
	const current = workspace.tabs.find(
		({ id }) => id === workspace.activeTabId,
	);

	// nothing goes under what is in a bar: it is not among the tabs
	if (!current || current.dock) return undefined;

	return current.parentId ?? (isFile(current) ? undefined : current.id);
};

/**
 * How the panes of a tab share its space: as it was arranged, or side by side when
 * it never was, or when what was kept is not about those panes any more.
 *
 * @param tab - the tab
 *
 * @returns its layout
 */
export const layoutOf = (tab: Pick<Tab, 'layout' | 'panes'>): PaneLayout => {
	const ids = tab.panes.map(({ id }) => id);
	const kept = tab.layout === undefined ? [] : leaves(tab.layout);
	const isAbout =
		kept.length === ids.length && ids.every((id) => kept.includes(id));

	return isAbout && tab.layout !== undefined
		? tab.layout
		: (rowOf(ids) ?? '');
};

/**
 * Opens a pane in a tab of its own, and goes to it.
 *
 * @param workspace - the tabs
 * @param pane - the pane to open
 * @param look - its name, colour, icon or group, when it has them
 *
 * @returns the tabs with the new one
 */
export const openTab = (
	workspace: Workspace,
	pane: NewPane,
	look: TabLook = {},
): Workspace => {
	const tab: Tab = {
		...look,
		activePaneId: pane.id,
		id: pane.id,
		panes: [pane],
	};
	// a tab of a group opens after the last one of it
	const last = look.groupId
		? workspace.tabs.findLastIndex(
				({ groupId }) => groupId === look.groupId,
			)
		: -1;

	return {
		...workspace,
		activeTabId: tab.id,
		tabs:
			last === -1
				? [...workspace.tabs, tab]
				: workspace.tabs.toSpliced(last + 1, 0, tab),
	};
};

/**
 * Whether the current tab has room for another pane.
 *
 * @param workspace - the tabs
 *
 * @returns true when it can be split
 */
export const canSplit = (workspace: Workspace) => {
	const tab = workspace.tabs.find(({ id }) => id === workspace.activeTabId);

	return tab !== undefined && tab.panes.length < MAX_PANES;
};

/**
 * Opens a pane at an edge of the current pane, which gives it half of its space. A
 * tab that is full, or no tab at all, gets it in a new tab.
 *
 * @param workspace - the tabs
 * @param pane - the pane to open
 * @param edge - the edge of the current pane it takes
 *
 * @returns the tabs with the new pane
 */
export const splitTab = (
	workspace: Workspace,
	pane: NewPane,
	edge: Edge = 'right',
): Workspace => {
	if (!canSplit(workspace)) return openTab(workspace, pane);

	return {
		...workspace,
		tabs: workspace.tabs.map((tab) =>
			tab.id === workspace.activeTabId
				? {
						...tab,
						activePaneId: pane.id,
						// a pane that arrives is seen: nothing fills the tab over it
						zoomedPaneId: undefined,
						panes: [...tab.panes, pane],
						layout: insertLeaf(
							layoutOf(tab),
							tab.activePaneId,
							pane.id,
							edge,
						),
					}
				: tab,
		),
	};
};

/**
 * Opens a pane beside another one, wherever that one is, without taking the keyboard:
 * what is shown to the person while they go on with what they do.
 *
 * @param workspace - the tabs
 * @param besideId - the pane it goes beside
 * @param pane - the pane to open
 *
 * @returns the tabs with it; the same ones when that tab has no room, or is gone
 */
export const openBeside = (
	workspace: Workspace,
	besideId: string,
	pane: NewPane,
): Workspace => {
	const at = workspace.tabs.find(({ panes }) =>
		panes.some(({ id }) => id === besideId),
	);

	if (!at || at.panes.length >= MAX_PANES) return workspace;

	return {
		...workspace,
		tabs: workspace.tabs.map((tab) =>
			tab === at
				? {
						...tab,
						zoomedPaneId: undefined,
						panes: [...tab.panes, pane],
						layout: insertLeaf(
							layoutOf(tab),
							besideId,
							pane.id,
							'right',
						),
					}
				: tab,
		),
	};
};

/**
 * Opens a pane in a tab of its own and stays where the person is.
 *
 * @param workspace - the tabs
 * @param pane - the pane to open
 * @param look - its name, its icon, the tab it goes under
 *
 * @returns the tabs with it
 */
export const openBehind = (
	workspace: Workspace,
	pane: NewPane,
	look: TabLook = {},
): Workspace => {
	const opened = openTab(workspace, pane, look);

	return {
		...opened,
		activeTabId: workspace.activeTabId ?? opened.activeTabId,
	};
};

/**
 * Takes a pane out of its tab without ending it: the tab goes with its last pane.
 *
 * @param workspace - the tabs
 * @param paneId - the pane
 *
 * @returns the pane and the tabs without it; nothing when no tab has it
 */
const takePane = (workspace: Workspace, paneId: string) => {
	const index = workspace.tabs.findIndex((tab) =>
		tab.panes.some(({ id }) => id === paneId),
	);

	if (index === -1) return undefined;

	const tab = workspace.tabs[index];
	const pane = tab.panes.find(({ id }) => id === paneId)!;
	const panes = tab.panes.filter(({ id }) => id !== paneId);
	const kept: Tab = {
		...tab,
		activePaneId:
			tab.activePaneId === paneId
				? (panes[0]?.id ?? '')
				: tab.activePaneId,
		zoomedPaneId: undefined,
		layout: removeLeaf(layoutOf(tab), paneId),
		panes,
	};

	return {
		index,
		pane,
		tab,
		tabs:
			panes.length > 0
				? workspace.tabs.with(index, kept)
				: workspace.tabs.toSpliced(index, 1),
	};
};

/**
 * Drops a pane on another: at one of its edges, or in its place. In its own tab it
 * moves (dropped in the middle, the two swap). From another tab it joins the tab of
 * the pane it is dropped on, while that one has room; in the middle it takes the
 * edge at the right.
 *
 * @param workspace - the tabs
 * @param paneId - the pane that is dropped
 * @param targetId - the pane it is dropped on
 * @param zone - where on it
 *
 * @returns the tabs with the pane in its new place
 */
export const dockPane = (
	workspace: Workspace,
	paneId: string,
	targetId: string,
	zone: Zone,
): Workspace => {
	const tabOf = (id: string) =>
		workspace.tabs.find(({ panes }) =>
			panes.some((pane) => pane.id === id),
		);
	const from = tabOf(paneId);
	const to = tabOf(targetId);

	if (!from || !to || paneId === targetId) return workspace;

	if (from.id === to.id)
		return {
			...workspace,
			tabs: workspace.tabs.map((tab) =>
				tab.id === to.id
					? {
							...tab,
							activePaneId: paneId,
							zoomedPaneId: undefined,
							layout: moveLeaf(
								layoutOf(tab),
								paneId,
								targetId,
								zone,
							),
						}
					: tab,
			),
		};

	if (to.panes.length >= MAX_PANES) return workspace;

	const taken = takePane(workspace, paneId)!;

	return prune({
		...workspace,
		activeTabId: to.id,
		tabs: taken.tabs.map((tab) =>
			tab.id === to.id
				? {
						...tab,
						activePaneId: paneId,
						zoomedPaneId: undefined,
						panes: [...tab.panes, taken.pane],
						layout: insertLeaf(
							layoutOf(tab),
							targetId,
							paneId,
							zone === 'center' ? 'right' : zone,
						),
					}
				: tab,
		),
	});
};

/**
 * Moves a pane to an edge of its tab: it takes that half of it.
 *
 * @param workspace - the tabs
 * @param paneId - the pane
 * @param edge - the edge of the tab
 *
 * @returns the tabs with the pane at that edge
 */
export const sendPane = (
	workspace: Workspace,
	paneId: string,
	edge: Edge,
): Workspace => ({
	...workspace,
	tabs: workspace.tabs.map((tab) =>
		tab.panes.length > 1 && tab.panes.some(({ id }) => id === paneId)
			? {
					...tab,
					activePaneId: paneId,
					zoomedPaneId: undefined,
					layout: sendLeaf(layoutOf(tab), paneId, edge),
				}
			: tab,
	),
});

/**
 * Gives a pane a tab of its own, after the tab it was in. A pane that is alone in
 * its tab stays where it is.
 *
 * @param workspace - the tabs
 * @param paneId - the pane
 *
 * @returns the tabs with the new one
 */
export const popPane = (workspace: Workspace, paneId: string): Workspace => {
	const taken = takePane(workspace, paneId);

	if (!taken || taken.tab.panes.length < 2) return workspace;

	// the tab it leaves may be named after it (it was its first pane), and it goes on being
	// that one for who names it (its files, a bar): two tabs never share a name
	const names = new Set(taken.tabs.map(({ id }) => id));
	const freeId = (wanted: string, turn = 2): string => {
		const id =
			turn === 2 && !names.has(wanted) ? wanted : `${wanted}~${turn}`;

		return names.has(id) ? freeId(wanted, turn + 1) : id;
	};
	const tab: Tab = {
		activePaneId: paneId,
		groupId: taken.tab.groupId,
		id: freeId(paneId),
		panes: [taken.pane],
	};

	return {
		...workspace,
		activeTabId: tab.id,
		tabs: taken.tabs.toSpliced(taken.index + 1, 0, tab),
	};
};

/** Puts a pane where another one is, as a new one of its tab. */
const putInPlace = (
	workspace: Workspace,
	paneId: string,
	next: Pane,
): Workspace => {
	const tab = workspace.tabs.find(({ panes }) =>
		panes.some(({ id }) => id === paneId),
	);

	if (!tab) return workspace;

	const now = (id: string) => (id === paneId ? next.id : id);
	const again: Tab = {
		...tab,
		activePaneId: now(tab.activePaneId),
		panes: tab.panes.map((other) => (other.id === paneId ? next : other)),
		...(tab.layout !== undefined && {
			layout: mapLeaves(tab.layout, now),
		}),
		...(tab.zoomedPaneId && { zoomedPaneId: now(tab.zoomedPaneId) }),
	};

	return {
		...workspace,
		tabs: workspace.tabs.map((other) => (other === tab ? again : other)),
	};
};

/**
 * Puts an agent in the place of a terminal, or of another agent.
 *
 * @param workspace - the tabs
 * @param paneId - what it takes the place of
 * @param agent - the pane of the agent
 *
 * @returns the tabs with it, its tab the one on show
 */
export const agentInPlace = (
	workspace: Workspace,
	paneId: string,
	agent: NewPane,
): Workspace => {
	const now = putInPlace(workspace, paneId, agent);
	const tab = now.tabs.find(({ panes }) =>
		panes.some(({ id }) => id === agent.id),
	);

	return tab ? { ...now, activeTabId: tab.id } : workspace;
};

/**
 * Starts again a terminal whose process ended: the same pane, in the same place, as a
 * new one, so that it gets a terminal and a process of its own.
 *
 * @param workspace - the tabs
 * @param paneId - the terminal that ended
 * @param newId - the id of the one that takes its place
 *
 * @returns the tabs; the same ones when it is not a terminal that ended
 */
export const restartPane = (
	workspace: Workspace,
	paneId: string,
	newId: string,
): Workspace => {
	const pane = workspace.tabs
		.flatMap(({ panes }) => panes)
		.find(({ id }) => id === paneId);

	if (pane?.kind !== 'terminal' || pane.exitCode === undefined)
		return workspace;

	return putInPlace(workspace, paneId, {
		...pane,
		exitCode: undefined,
		id: newId,
	});
};

/**
 * Leaves a shell where an agent was: the same place of the same tab, with what the tab
 * is called and looks like, and nothing of the agent.
 *
 * @param workspace - the tabs
 * @param paneId - the pane of the agent
 * @param shell - the terminal that takes its place
 *
 * @returns the tabs; the same ones when the pane is not of an agent
 */
export const shellInPlace = (
	workspace: Workspace,
	paneId: string,
	shell: NewPane,
): Workspace => {
	const pane = workspace.tabs
		.flatMap(({ panes }) => panes)
		.find(({ id }) => id === paneId);

	return pane?.kind === 'agent'
		? putInPlace(workspace, paneId, shell)
		: workspace;
};

/**
 * Closes a pane. Its tab goes with its last pane, and the tab beside it becomes the
 * current one.
 *
 * @param workspace - the tabs
 * @param paneId - the pane to close
 *
 * @returns the tabs without it
 */
export const closePane = (workspace: Workspace, paneId: string): Workspace => {
	const index = workspace.tabs.findIndex((tab) =>
		tab.panes.some(({ id }) => id === paneId),
	);

	if (index === -1) return workspace;

	const tab = workspace.tabs[index];
	const panes = tab.panes.filter(({ id }) => id !== paneId);

	if (panes.length > 0) {
		const kept: Tab = {
			...tab,
			activePaneId:
				tab.activePaneId === paneId ? panes[0].id : tab.activePaneId,
			zoomedPaneId: undefined,
			layout: removeLeaf(layoutOf(tab), paneId),
			panes,
		};

		return {
			...workspace,
			tabs: workspace.tabs.with(index, kept),
		};
	}

	const tabs = workspace.tabs.toSpliced(index, 1);
	const strip = stripTabs({ tabs });
	// a file gives way to the one before it, or to the tab it is under; what was in a
	// bar, to what is on show among the tabs
	const neighbor = tab.dock
		? mainTab({ ...workspace, activeTabId: null, tabs })
		: tab.parentId
			? strip[index - 1]
			: strip[Math.min(index, strip.length - 1)];

	return prune({
		...workspace,
		activeTabId:
			workspace.activeTabId === tab.id
				? (neighbor?.id ?? null)
				: workspace.activeTabId,
		tabs,
	});
};

/**
 * Closes a tab and every pane in it.
 *
 * @param workspace - the tabs
 * @param tabId - the tab to close
 *
 * @returns the tabs without it
 */
export const closeTab = (workspace: Workspace, tabId: string): Workspace => {
	const tab = workspace.tabs.find(({ id }) => id === tabId);

	return (tab?.panes ?? []).reduce(
		(next, pane) => closePane(next, pane.id),
		workspace,
	);
};

/**
 * Goes to the tab a number of places away, around the ends.
 *
 * @param workspace - the tabs
 * @param step - how many tabs forward (negative: back)
 *
 * @returns the tabs, the other one current
 */
export const cycleTab = (workspace: Workspace, step: number): Workspace => {
	const strip = stripTabs(workspace);
	const count = strip.length;
	const index = strip.findIndex(({ id }) => id === mainTab(workspace)?.id);

	if (count === 0 || index === -1) return workspace;

	const next = (((index + step) % count) + count) % count;

	return { ...workspace, activeTabId: strip[next].id };
};

/**
 * Makes a pane the one that takes the keyboard, and its tab the current one.
 *
 * @param workspace - the tabs
 * @param paneId - the pane
 *
 * @returns the tabs, that pane current
 */
export const focusPane = (workspace: Workspace, paneId: string): Workspace => {
	const tab = workspace.tabs.find(({ panes }) =>
		panes.some(({ id }) => id === paneId),
	);

	if (!tab) return workspace;

	// the pane that fills the tab is the one with the keyboard
	const zoomedPaneId = tab.zoomedPaneId && paneId;
	const isThere =
		workspace.activeTabId === tab.id &&
		tab.activePaneId === paneId &&
		tab.zoomedPaneId === zoomedPaneId;

	// a click on the pane that already has the keyboard changes nothing: nobody that
	// reads the tabs is drawn again, and the session is not written
	if (isThere) return workspace;

	return {
		...workspace,
		activeTabId: tab.id,
		tabs: workspace.tabs.map((other) =>
			other === tab
				? { ...tab, activePaneId: paneId, zoomedPaneId }
				: other,
		),
	};
};

/**
 * Changes a pane: its title, its folder, or the exit code of its process.
 *
 * @param workspace - the tabs
 * @param paneId - the pane
 * @param change - what changes of it
 *
 * @returns the tabs with the pane changed
 */
export const updatePane = (
	workspace: Workspace,
	paneId: string,
	change: Partial<
		Pick<
			Pane,
			| 'api'
			| 'cwd'
			| 'document'
			| 'exitCode'
			| 'isDirty'
			| 'query'
			| 'regex'
			| 'title'
			| 'url'
		>
	>,
): Workspace => {
	const held = workspace.tabs
		.flatMap(({ panes }) => panes)
		.find(({ id }) => id === paneId);
	const keys = Object.keys(change) as (keyof typeof change)[];

	// told what it already is (a prompt in the same folder, the same title): the same
	// tabs, so nobody that reads them is drawn again and the session is not written
	if (!held || keys.every((key) => Object.is(held[key], change[key])))
		return workspace;

	return {
		...workspace,
		tabs: workspace.tabs.map((tab) =>
			tab.panes.includes(held)
				? {
						...tab,
						panes: tab.panes.map((pane) =>
							pane === held ? { ...pane, ...change } : pane,
						),
					}
				: tab,
		),
	};
};

/**
 * The pane that takes the keyboard.
 *
 * @param workspace - the tabs
 *
 * @returns the pane, or none when no tab is open
 */
export const activePane = (workspace: Workspace): Pane | undefined => {
	const tab = workspace.tabs.find(({ id }) => id === workspace.activeTabId);

	return tab?.panes.find(({ id }) => id === tab.activePaneId);
};

/**
 * The path of a new draft: the first of its name that no open document has.
 *
 * @param workspace - the workspace
 * @param name - what it is called (`request`)
 * @param extension - what kind of file it will be (`http`)
 *
 * @returns the path, under the root of the drafts
 */
export const draftPath = (
	workspace: Workspace,
	name: string,
	extension: string,
) => {
	const taken = new Set(
		workspace.tabs.flatMap(({ panes }) =>
			panes.map(({ document }) => document?.path),
		),
	);
	let count = 1;

	while (taken.has(`${DRAFT_ROOT}${name}-${count}.${extension}`)) count += 1;

	return `${DRAFT_ROOT}${name}-${count}.${extension}`;
};

/**
 * Opens a file. A file that is already open is gone to, not opened twice; a look at
 * a file (a preview) takes the pane of the look before it, so that looking around
 * does not fill the window with tabs.
 *
 * @param workspace - the workspace
 * @param pane - the document pane to open
 * @param ownerId - the tab it goes under, or `null` for none; not said, it is the
 * current tab, or the one the current file is under
 *
 * @returns the workspace with the file on show
 */
export const openDocument = (
	workspace: Workspace,
	pane: NewPane,
	ownerId?: string | null,
): Workspace => {
	const wanted = pane.document;

	if (!wanted) return workspace;

	const panes = workspace.tabs.flatMap((tab) => tab.panes);
	const same = panes.find(({ document }) => document?.path === wanted.path);

	if (same) {
		const focused = focusPane(workspace, same.id);

		// asked for to keep, a look at it becomes a tab that stays
		return wanted.isPreview || !same.document?.isPreview
			? focused
			: updatePane(focused, same.id, {
					document: { ...same.document, isPreview: false },
				});
	}

	const look = panes.find(
		({ document, isDirty }) => document?.isPreview && !isDirty,
	);

	const parentId =
		ownerId === undefined ? ownerOf(workspace) : (ownerId ?? undefined);

	if (wanted.isPreview && look) {
		const shown = updatePane(focusPane(workspace, look.id), look.id, {
			cwd: pane.cwd,
			document: wanted,
			title: pane.title,
		});

		return nestTabs({
			...shown,
			tabs: shown.tabs.map((tab) =>
				tab.id === shown.activeTabId && isFile(tab)
					? { ...tab, parentId }
					: tab,
			),
		});
	}

	return nestTabs(openTab(workspace, pane, parentId ? { parentId } : {}));
};

/**
 * The pane a tab is named after: the one that takes the keyboard in it.
 *
 * @param tab - the tab
 *
 * @returns its pane
 */
export const namingPane = (tab: Tab) =>
	tab.panes.find(({ id }) => id === tab.activePaneId) ?? tab.panes[0];

/**
 * The name on a tab: the one the person gave it, or the title of its pane.
 *
 * @param tab - the tab
 *
 * @returns its name
 */
export const tabTitle = (tab: Tab) => tab.name || namingPane(tab).title;

/**
 * Whether a tab is told by the program it runs: a terminal alone in it, with no icon
 * chosen for the tab.
 *
 * @param tab - the tab
 *
 * @returns whether it is
 */
export const isPlainTerminal = (tab: Tab) =>
	!tab.icon && tab.panes.length === 1 && tab.panes[0].kind === 'terminal';

/**
 * Whether a tab shows an avatar while the person has Claude open in it: when it was given
 * one, and then as the settings say, which an icon chosen for it comes before.
 *
 * @param tab - the tab
 * @param isUsual - what the settings say
 *
 * @returns whether it does
 */
export const showsClaude = (
	{ avatar, icon }: Pick<Tab, 'avatar' | 'icon'>,
	isUsual: boolean,
) => Boolean(avatar) || (isUsual && !icon);

/**
 * The icon of a tab: its own, or the one of what it runs.
 *
 * @param tab - the tab
 *
 * @returns the name of an icon
 */
export const tabIcon = (tab: Tab) => {
	if (tab.icon) return tab.icon;
	if (namingPane(tab).kind === 'agent') return 'bot';
	if (namingPane(tab).kind === 'document') return 'file';
	if (namingPane(tab).kind === 'flow') return 'workflow';
	if (namingPane(tab).kind === 'http') return 'send';
	if (namingPane(tab).kind === 'query') return 'database';
	if (namingPane(tab).kind === 'regex') return 'regex';
	if (namingPane(tab).kind === 'browser') return 'globe';
	if (namingPane(tab).kind === 'history') return 'git-commit';
	if (['diff', 'proposal'].includes(namingPane(tab).kind)) return 'columns';
	if (namingPane(tab).kind === 'merge') return 'git-merge';

	return tab.panes.length > 1 ? 'columns' : 'terminal';
};

/**
 * The last part of a folder, to show it in little room.
 *
 * @param path - the folder
 *
 * @returns its name; the whole path when it has no parts (a drive, the root)
 */
export const folderName = (path: string | undefined) => {
	if (!path) return '';

	const parts = path.split(/[/\\]/u).filter(Boolean);

	return parts.length > 1 ? parts.at(-1)! : path;
};

/**
 * Changes how a tab looks: its name, its colour or its icon. An empty value takes
 * it back to what its pane gives.
 *
 * @param workspace - the tabs
 * @param tabId - the tab
 * @param look - what changes
 *
 * @returns the tabs with that one changed
 */
export const styleTab = (
	workspace: Workspace,
	tabId: string,
	look: Partial<Omit<TabLook, 'groupId' | 'parentId'>> &
		Partial<Pick<Tab, 'isStarred'>>,
): Workspace => ({
	...workspace,
	tabs: workspace.tabs.map((tab) => {
		if (tab.id !== tabId) return tab;

		const next = { ...tab, ...look };

		if ('name' in look) next.name = look.name?.trim() || undefined;

		return next;
	}),
});

/**
 * Leaves a star on some tabs, and on no other.
 *
 * @param workspace - the tabs
 * @param tabIds - the ones that have it
 *
 * @returns the tabs, with those stars
 */
export const setStars = (
	workspace: Workspace,
	tabIds: readonly string[],
): Workspace => ({
	...workspace,
	tabs: workspace.tabs.map((tab) => {
		const isStarred = tabIds.includes(tab.id);

		return isStarred === (tab.isStarred ?? false)
			? tab
			: { ...tab, isStarred: isStarred || undefined };
	}),
});

/**
 * Makes a pane fill its tab, or shows the panes side by side again.
 *
 * @param workspace - the tabs
 * @param paneId - the pane
 *
 * @returns the tabs with that pane zoomed, or not any more
 */
export const zoomPane = (workspace: Workspace, paneId: string): Workspace => ({
	...workspace,
	tabs: workspace.tabs.map((tab) => {
		if (tab.panes.length < 2 || !tab.panes.some(({ id }) => id === paneId))
			return tab;

		return tab.zoomedPaneId
			? { ...tab, zoomedPaneId: undefined }
			: { ...tab, activePaneId: paneId, zoomedPaneId: paneId };
	}),
});

/**
 * Takes a tab to a bar, where it stays on show, with the keyboard. It leaves its group
 * and the tab it was under; the files under it are tabs like the others.
 *
 * @param workspace - the tabs
 * @param tabId - the tab
 * @param side - the bar
 *
 * @returns the tabs, that one in the bar
 */
export const dockTab = (
	workspace: Workspace,
	tabId: string,
	side: Side,
): Workspace =>
	workspace.tabs.some(({ id }) => id === tabId)
		? {
				...workspace,
				activeTabId: tabId,
				tabs: workspace.tabs.map((tab) =>
					tab.id === tabId
						? {
								...tab,
								groupId: undefined,
								parentId: undefined,
								dock: side,
								// what is taken to a place of its own is no look at a file
								panes: tab.panes.map((pane) =>
									pane.document?.isPreview
										? {
												...pane,
												document: {
													...pane.document,
													isPreview: false,
												},
											}
										: pane,
								),
							}
						: tab,
				),
			}
		: workspace;

/**
 * Keeps what is true of the tabs in the bars, whatever changed: they are after the
 * others, in no group and under none, and one of the others is on show.
 *
 * @param before - the tabs before the change
 * @param workspace - the tabs after it
 *
 * @returns the tabs, so
 */
export const settleDocks = (
	before: Workspace,
	workspace: Workspace,
): Workspace => {
	const docked = workspace.tabs.filter(({ dock }) => dock);

	if (docked.length === 0) {
		if (workspace.mainTabId === undefined) return workspace;

		const { mainTabId: _, ...rest } = workspace;

		return rest;
	}

	const strip = stripTabs(workspace);
	const wasAt = stripTabs(before).findIndex(
		({ id }) => id === mainTab(before)?.id,
	);
	const isLoose = docked.some(({ id }) =>
		strip.some(({ parentId }) => parentId === id),
	);

	const mainTabId = (
		mainTab(workspace) ??
		strip[wasAt === -1 ? 0 : Math.min(wasAt, strip.length - 1)]
	)?.id;
	const tabs = [
		...(isLoose
			? strip.map((tab) =>
					docked.some(({ id }) => id === tab.parentId)
						? freed(tab)
						: tab,
				)
			: strip),
		...docked,
	];

	// already so: the same tabs are given back, and who reads them is not woken
	if (
		mainTabId === workspace.mainTabId &&
		tabs.every((tab, index) => tab === workspace.tabs[index])
	)
		return prune(workspace);

	return prune({ ...workspace, mainTabId, tabs });
};

/** A run of tabs as the bar shows them: the tabs of one group, or one loose tab. */
export interface TabSection {
	tabs: Tab[];
	group?: TabGroup;
}

/**
 * The tabs as the bar shows them: each group once, where its first tab is, and the
 * loose tabs in between.
 *
 * @param workspace - the tabs
 *
 * @returns the sections, in order
 */
export const tabSections = (workspace: Workspace): TabSection[] => {
	const sections: TabSection[] = [];

	for (const tab of stripTabs(workspace)) {
		const group = workspace.groups.find(({ id }) => id === tab.groupId);
		const last = sections.at(-1);

		if (group && last?.group?.id === group.id) last.tabs.push(tab);
		else sections.push({ group, tabs: [tab] });
	}

	return sections;
};

/** A place along the bar of tabs, as if the one that goes to it were not in it. */
export interface TabPlace {
	/** The group it goes in; none, it is loose. */
	groupId?: string;
	/** How many of the other tabs are before it. */
	index: number;
}

/**
 * Puts a tab at a place: in a group, among its tabs, or loose, never in the middle
 * of a group it is not in.
 *
 * @param workspace - the tabs
 * @param tabId - the tab
 * @param place - where it goes
 *
 * @returns the tabs in their new order; the same ones when it was there already
 */
export const placeTab = (
	workspace: Workspace,
	tabId: string,
	place: TabPlace,
): Workspace => {
	const from = workspace.tabs.findIndex(({ id }) => id === tabId);

	if (from === -1) return workspace;

	const tab = workspace.tabs[from];
	const rest = stripTabs({ tabs: workspace.tabs.toSpliced(from, 1) });
	const docked = workspace.tabs.filter(
		({ id, dock }) => dock && id !== tabId,
	);
	const groupId = workspace.groups.some(({ id }) => id === place.groupId)
		? place.groupId
		: undefined;
	const first = groupId
		? rest.findIndex((other) => other.groupId === groupId)
		: -1;
	let at = Math.max(0, Math.min(place.index, rest.length));

	if (first === -1) {
		const around = rest[at]?.groupId;

		// in the middle of another group: after it, whole
		if (around && rest[at - 1]?.groupId === around)
			at = rest.findLastIndex((other) => other.groupId === around) + 1;
	} else {
		const last = rest.findLastIndex((other) => other.groupId === groupId);

		at = Math.max(first, Math.min(at, last + 1));
	}

	// between a tab and its files, or among them, a file is one of them
	const before = rest[at - 1];
	const owner = before?.parentId ?? before?.id;
	const isAmong =
		isFile(tab) &&
		owner !== undefined &&
		(owner === tab.parentId || rest[at]?.parentId === owner);
	const parentId = isAmong ? owner : undefined;

	if (
		!tab.dock &&
		at === from &&
		tab.groupId === groupId &&
		tab.parentId === parentId
	)
		return workspace;

	return nestTabs(
		prune({
			...workspace,
			tabs: [
				...rest.toSpliced(at, 0, {
					...tab,
					groupId,
					...(parentId !== tab.parentId && { parentId }),
					...(tab.dock && { dock: undefined }),
				}),
				...docked,
			],
		}),
	);
};

/**
 * Takes a tab out of its bar: it is the last of the tabs, and the one on show.
 *
 * @param workspace - the tabs
 * @param tabId - the tab
 *
 * @returns the tabs, that one among them
 */
export const undockTab = (workspace: Workspace, tabId: string): Workspace => ({
	...placeTab(workspace, tabId, { index: stripTabs(workspace).length }),
	activeTabId: tabId,
});

/**
 * Puts a whole group at a place, between the loose tabs and the other groups.
 *
 * @param workspace - the tabs
 * @param groupId - the group
 * @param index - how many of the others, loose tabs or groups, are before it
 *
 * @returns the tabs in their new order; the same ones when it was there already
 */
export const placeGroup = (
	workspace: Workspace,
	groupId: string,
	index: number,
): Workspace => {
	const sections = tabSections(workspace);
	const from = sections.findIndex(({ group }) => group?.id === groupId);
	const at = Math.max(0, Math.min(index, sections.length - 1));

	if (from === -1 || at === from) return workspace;

	return {
		...workspace,
		tabs: [
			...sections
				.toSpliced(from, 1)
				.toSpliced(at, 0, sections[from])
				.flatMap(({ tabs }) => tabs),
			...workspace.tabs.filter(({ dock }) => dock),
		],
	};
};

/**
 * Moves a tab one place, towards the start or the end. At the edge of its group it
 * leaves it; it never jumps into the middle of another.
 *
 * @param workspace - the tabs
 * @param tabId - the tab
 * @param step - 1 towards the end, -1 towards the start
 *
 * @returns the tabs in their new order
 */
const shiftHead = (
	workspace: Workspace,
	tabId: string,
	step: -1 | 1,
): Workspace => {
	const from = workspace.tabs.findIndex(({ id }) => id === tabId);
	const tab = workspace.tabs[from];
	const neighbor = workspace.tabs[from + step];

	if (!tab) return workspace;

	// at the edge of its group: it steps out and stays where it is
	if (tab.groupId && neighbor?.groupId !== tab.groupId)
		return prune({
			...workspace,
			tabs: workspace.tabs.with(from, { ...tab, groupId: undefined }),
		});

	if (!neighbor) return workspace;

	// before a group: it goes around it, whole
	if (neighbor.groupId && neighbor.groupId !== tab.groupId) {
		const ofGroup = (other: Tab) => other.groupId === neighbor.groupId;
		const edge =
			step === 1
				? workspace.tabs.findLastIndex(ofGroup)
				: workspace.tabs.findIndex(ofGroup);

		return {
			...workspace,
			tabs: workspace.tabs.toSpliced(from, 1).toSpliced(edge, 0, tab),
		};
	}

	return {
		...workspace,
		tabs: workspace.tabs.toSpliced(from, 1).toSpliced(from + step, 0, tab),
	};
};

/**
 * Moves a tab one place, towards the start or the end, with the files under it. A
 * file moves among the ones of its tab, and past them it is a tab like the others.
 *
 * @param workspace - the tabs
 * @param tabId - the tab
 * @param step - 1 towards the end, -1 towards the start
 *
 * @returns the tabs in their new order
 */
export const shiftTab = (
	workspace: Workspace,
	tabId: string,
	step: -1 | 1,
): Workspace => {
	const from = workspace.tabs.findIndex(({ id }) => id === tabId);
	const tab = workspace.tabs[from];

	if (!tab?.parentId) {
		const heads = workspace.tabs.filter(({ parentId }) => !parentId);
		const files = workspace.tabs.filter(({ parentId }) => parentId);

		if (files.length === 0) return shiftHead(workspace, tabId, step);

		const moved = shiftHead({ ...workspace, tabs: heads }, tabId, step);

		return nestTabs({ ...moved, tabs: [...moved.tabs, ...files] });
	}

	const isAmong = workspace.tabs[from + step]?.parentId === tab.parentId;
	const at =
		isAmong || step === 1
			? from + step
			: workspace.tabs.findIndex(({ id }) => id === tab.parentId);

	return nestTabs({
		...workspace,
		tabs: workspace.tabs
			.toSpliced(from, 1)
			.toSpliced(at, 0, isAmong ? tab : freed(tab)),
	});
};

/**
 * Puts a tab in a group, after its last tab, or takes it out of its group.
 *
 * @param workspace - the tabs
 * @param tabId - the tab
 * @param groupId - the group; none to take it out
 *
 * @returns the tabs, that one in its new place
 */
export const assignTab = (
	workspace: Workspace,
	tabId: string,
	groupId: string | undefined,
): Workspace => {
	const from = workspace.tabs.findIndex(({ id }) => id === tabId);
	const tab = workspace.tabs[from];

	if (!tab || tab.groupId === groupId) return workspace;

	const rest = workspace.tabs.toSpliced(from, 1);
	// out of a group, it stays right after it; into one, after its last tab
	const last = rest.findLastIndex(
		(other) => other.groupId === (groupId ?? tab.groupId),
	);
	const at = last === -1 ? from : last + 1;

	return nestTabs(
		prune({
			...workspace,
			tabs: rest.toSpliced(at, 0, { ...freed(tab), groupId }),
		}),
	);
};

/**
 * Takes a file out from under its tab: it is a tab like the others, after it.
 *
 * @param workspace - the tabs
 * @param tabId - the file
 *
 * @returns the tabs, that one on its own
 */
export const freeTab = (workspace: Workspace, tabId: string): Workspace =>
	nestTabs({
		...workspace,
		tabs: workspace.tabs.map((tab) =>
			tab.id === tabId ? freed(tab) : tab,
		),
	});

/**
 * Folds the files under a tab away, or shows them.
 *
 * @param workspace - the tabs
 * @param tabId - the tab they are under
 *
 * @returns the tabs, with those files the other way
 */
export const foldTab = (workspace: Workspace, tabId: string): Workspace => ({
	...workspace,
	tabs: workspace.tabs.map((tab) =>
		tab.id === tabId ? { ...tab, isFolded: !tab.isFolded } : tab,
	),
});

/**
 * Starts a group with a tab in it.
 *
 * @param workspace - the tabs
 * @param tabId - its first tab
 * @param group - the new group
 *
 * @returns the tabs with the new group
 */
export const groupTab = (
	workspace: Workspace,
	tabId: string,
	group: Omit<TabGroup, 'collapsed'>,
): Workspace => {
	if (!workspace.tabs.some(({ id }) => id === tabId)) return workspace;

	return assignTab(
		{
			...workspace,
			groups: [...workspace.groups, { ...group, collapsed: false }],
		},
		tabId,
		group.id,
	);
};

/**
 * A group that is about to be made. Each new one takes the next colour, so two are told
 * apart at a glance.
 *
 * @param workspace - the tabs
 * @param name - what it is called
 *
 * @returns the group
 */
export const newGroup = (
	{ groups }: Workspace,
	name: string,
): Omit<TabGroup, 'collapsed'> => ({
	id: crypto.randomUUID(),
	color: TAB_COLORS[groups.length % TAB_COLORS.length]!,
	name,
});

/**
 * Makes a group of two tabs, where the second is.
 *
 * @param workspace - the tabs
 * @param tabId - the one that goes to the other
 * @param ontoId - the other, which stays in its place
 * @param group - the group
 *
 * @returns the tabs, one after the other in it
 */
export const joinTabs = (
	workspace: Workspace,
	tabId: string,
	ontoId: string,
	group: Omit<TabGroup, 'collapsed'>,
): Workspace =>
	tabId !== ontoId && workspace.tabs.some(({ id }) => id === tabId)
		? assignTab(groupTab(workspace, ontoId, group), tabId, group.id)
		: workspace;

/**
 * Changes a group: its name, its colour, or whether its tabs are folded away.
 *
 * @param workspace - the tabs
 * @param groupId - the group
 * @param change - what changes of it
 *
 * @returns the tabs with the group changed
 */
export const updateGroup = (
	workspace: Workspace,
	groupId: string,
	change: Partial<Omit<TabGroup, 'id'>>,
): Workspace => ({
	...workspace,
	groups: workspace.groups.map((group) =>
		group.id === groupId
			? {
					...group,
					...change,
					name: change.name?.trim() || group.name,
				}
			: group,
	),
});

/**
 * Takes a group apart: its tabs stay, in no group.
 *
 * @param workspace - the tabs
 * @param groupId - the group
 *
 * @returns the tabs without that group
 */
export const ungroup = (workspace: Workspace, groupId: string): Workspace =>
	prune({
		...workspace,
		tabs: workspace.tabs.map((tab) =>
			tab.groupId === groupId ? { ...tab, groupId: undefined } : tab,
		),
	});

/**
 * The tabs that would close with "close the others".
 *
 * @param workspace - the tabs
 * @param tabId - the tab that stays
 *
 * @returns the other tabs
 */
export const otherTabs = (workspace: Workspace, tabId: string) =>
	stripTabs(workspace).filter(({ id }) => id !== tabId);

/** What is kept of a tab between runs. Agents are not: starting one is the person's. */
export interface SavedTab {
	groupId?: string;
	/** Its id in that run: what the files under it say. */
	id?: string;
	/** The tab it is under, by its id in that run. */
	parentId?: string;
	panes: Array<{
		/** The account of Claude it ran with. */
		accountId?: string;
		profileId?: string;
		title: string;
		/** The agent of a closed tab: who ran it, not what it did. */
		agent?: { harnessId: string; providerId: string };
		/** What was open in the client of APIs. */
		api?: ApiOpen;
		cwd?: string;
		/** The file of a document pane. */
		file?: string;
		/** What an editor of a database had. */
		query?: PaneQuery;
		/** What one that tries expressions had. */
		regex?: RegexWork;
		/** Where a page of the web was. */
		url?: string;
	}>;
	avatar?: string;
	color?: TabColor;
	/** The bar it was in. */
	dock?: Side;
	icon?: string;
	isStarred?: boolean;
	/** How its panes share its space, by their places in `panes`. */
	layout?: Layout<number>;
	name?: string;
}

export interface SavedSession {
	groups: TabGroup[];
	tabs: SavedTab[];
	version: 1;
	/** The index of the tab that was the current one. */
	active?: number;
}

/**
 * The layout of a tab by the places of the panes that are kept of it: the others
 * leave their space to what they shared it with.
 *
 * @param tab - the tab
 * @param kept - the panes of it that are kept, in their order
 *
 * @returns the layout; nothing for a tab left with one pane
 */
const placesOf = (tab: Tab, kept: readonly Pane[]) => {
	const ids = kept.map(({ id }) => id);
	const layout = tab.panes
		.filter(({ id }) => !ids.includes(id))
		.reduce<PaneLayout | undefined>(
			(left, { id }) => left && removeLeaf(left, id),
			layoutOf(tab),
		);

	return layout === undefined || ids.length < 2
		? undefined
		: mapLeaves(layout, (id) => ids.indexOf(id));
};

/**
 * The layout a tab has once its panes exist again, from the places that were kept.
 *
 * @param places - the layout, by the places of the panes
 * @param panes - the panes, in the order they were kept
 *
 * @returns the layout by their ids; nothing when it is not about those panes
 */
export const layoutFrom = (
	places: unknown,
	panes: readonly Pane[],
): PaneLayout | undefined => {
	const layout = readLayout(places, panes.length);

	return layout === undefined || panes.length < 2
		? undefined
		: mapLeaves(layout, (place) => panes[place].id);
};

/**
 * What to keep of a tab to open it again: how it looks, and what each pane was on.
 * Never its arguments, its variables or what it said.
 *
 * @param tab - the tab
 * @param panes - the panes of it that are kept
 *
 * @returns the tab, as it is written
 */
export const saveTab = (tab: Tab, panes: readonly Pane[]): SavedTab => ({
	...(tab.dock && { dock: tab.dock }),
	groupId: tab.groupId,
	id: tab.id,
	parentId: tab.parentId,
	...(tab.avatar && { avatar: tab.avatar }),
	color: tab.color,
	icon: tab.icon,
	...(tab.isStarred && { isStarred: true }),
	layout: placesOf(tab, panes),
	name: tab.name,
	panes: panes.map((pane) => ({
		...(pane.launch.accountId && { accountId: pane.launch.accountId }),
		profileId: pane.profileId,
		cwd: pane.cwd ?? pane.launch.cwd,
		file: pane.document?.path,
		...(pane.api && { api: keptApi(pane) }),
		...(pane.query && { query: keptQuery(pane.query) }),
		...(pane.regex && { regex: keptRegex(pane.regex) }),
		...(pane.url && { url: pane.url }),
		title: pane.title,
	})),
});

/**
 * What to keep of the window for the next run: its terminals, with how their tabs
 * look and the folder each was in.
 *
 * @param workspace - the tabs
 *
 * @returns the session
 */
export const saveSession = (workspace: Workspace): SavedSession => {
	const kept = workspace.tabs
		.map((tab) => ({
			tab,
			panes: tab.panes.filter(
				(pane) =>
					(pane.kind === 'terminal' && pane.exitCode === undefined) ||
					// a draft is in no file: there is nothing to open again
					(pane.kind === 'document' &&
						!isDraft(pane.document?.path ?? '')) ||
					(pane.kind === 'http' && keptApi(pane).tabs.length > 0) ||
					pane.kind === 'query' ||
					pane.kind === 'regex' ||
					// one that went nowhere is not opened again
					(pane.kind === 'browser' && Boolean(pane.url)),
			),
		}))
		.filter(({ panes }) => panes.length > 0);
	const shown = mainTab(workspace)?.id;
	const active = kept.findIndex(({ tab }) => tab.id === shown);
	const tabs = kept.map(({ panes, tab }) => saveTab(tab, panes));
	const used = new Set(tabs.map(({ groupId }) => groupId));

	return {
		active: active === -1 ? undefined : active,
		groups: workspace.groups.filter(({ id }) => used.has(id)),
		tabs,
		version: 1,
	};
};

const text = (from: unknown) =>
	typeof from === 'string' && from ? from : undefined;

/** What an editor of a database had; it is not run again by itself. */
const readQuery = (value: unknown): { query?: PaneQuery } => {
	const query = value as Partial<PaneQuery> | null | undefined;
	const connectionId = text(query?.connectionId);

	return connectionId
		? {
				query: keptQuery({
					connectionId,
					database: text(query?.database),
					text: text(query?.text) ?? '',
				}),
			}
		: {};
};

/**
 * Reads a kept tab, trusting nothing of it.
 *
 * @param value - what was kept
 *
 * @returns the tab; nothing when it is not one
 */
export const readTab = (value: unknown): SavedTab | undefined => {
	if (typeof value !== 'object' || value === null) return undefined;

	const tab = value as Record<string, unknown>;
	const panes = (Array.isArray(tab.panes) ? tab.panes : [])
		.slice(0, MAX_PANES)
		.flatMap((pane: Record<string, unknown> | null) => {
			if (!pane) return [];

			const agent = pane.agent as Record<string, unknown> | undefined;
			const harnessId = text(agent?.harnessId);
			const providerId = text(agent?.providerId);
			const regex = readRegex(pane.regex);

			return [
				{
					...(text(pane.accountId) && {
						accountId: text(pane.accountId),
					}),
					profileId: text(pane.profileId),
					cwd: localFolder(text(pane.cwd)),
					file: localFolder(text(pane.file)),
					title: text(pane.title) ?? '',
					...(pane.api !== undefined && { api: readOpen(pane.api) }),
					...readQuery(pane.query),
					...(regex && { regex }),
					...(isWebUrl(pane.url) && { url: pane.url }),
					...(harnessId &&
						providerId && { agent: { harnessId, providerId } }),
				},
			];
		});

	return panes.length === 0
		? undefined
		: {
				...(SIDES.includes(tab.dock as Side) && {
					dock: tab.dock as Side,
				}),
				groupId: text(tab.groupId),
				id: text(tab.id),
				parentId: text(tab.parentId),
				...(text(tab.avatar) && { avatar: text(tab.avatar) }),
				color: isTabColor(tab.color) ? tab.color : undefined,
				icon: text(tab.icon),
				...(tab.isStarred === true && { isStarred: true }),
				layout: readLayout(tab.layout, panes.length),
				name: text(tab.name),
				panes,
			};
};

/**
 * Reads a kept session, trusting nothing of it: the file may be old, or written by
 * hand.
 *
 * @param value - what the file holds
 *
 * @returns the session; nothing when it is not one
 */
export const readSession = (value: unknown): SavedSession | null => {
	if (typeof value !== 'object' || value === null) return null;

	const { active, groups, tabs, version } = value as Record<string, unknown>;

	if (version !== 1 || !Array.isArray(tabs)) return null;

	const readGroups = (Array.isArray(groups) ? groups : []).flatMap(
		(group: Record<string, unknown> | null): TabGroup[] =>
			group && text(group.id) && text(group.name)
				? [
						{
							id: text(group.id)!,
							collapsed: group.collapsed === true,
							...(text(group.icon) && { icon: text(group.icon) }),
							name: text(group.name)!,
							color: isTabColor(group.color)
								? group.color
								: 'blue',
						},
					]
				: [],
	);
	const readTabs = tabs.flatMap((tab): SavedTab[] => {
		const read = readTab(tab);

		return read
			? [
					{
						...read,
						groupId: readGroups.some(
							({ id }) => id === read.groupId,
						)
							? read.groupId
							: undefined,
					},
				]
			: [];
	});

	if (readTabs.length === 0) return null;

	return {
		groups: readGroups,
		tabs: readTabs,
		version: 1,
		active:
			typeof active === 'number' && readTabs[active] ? active : undefined,
	};
};

/** A tab as it goes from one window to another: what it is, without its ids. */
export interface TabTransfer {
	/** The pane that has the keyboard, by its place. */
	active: number;
	look: Pick<Tab, 'avatar' | 'color' | 'icon' | 'isStarred' | 'name'>;
	panes: Pane[];
	/** The group it was in: it joins one of the same name and colour, or makes it. */
	group?: Pick<TabGroup, 'color' | 'icon' | 'name'>;
	/** How its panes share its space, by their places in `panes`. */
	layout?: Layout<number>;
	/** The pane that fills the tab, by its place. */
	zoomed?: number;
}

/**
 * A tab as another window can take it.
 *
 * @param workspace - the workspace
 * @param tabId - the tab that leaves
 *
 * @returns the tab, without what only means something here; nothing when it is gone
 */
export const exportTab = (
	workspace: Workspace,
	tabId: string,
): TabTransfer | undefined => {
	const tab = workspace.tabs.find(({ id }) => id === tabId);

	if (!tab) return undefined;

	// what Claude proposes is answered in the window that was asked: it stays there
	const panes = tab.panes.filter(({ kind }) => kind !== 'proposal');

	if (panes.length === 0) return undefined;

	const group = workspace.groups.find(({ id }) => id === tab.groupId);
	const place = (paneId: string | undefined) => {
		const index = panes.findIndex(({ id }) => id === paneId);

		return index === -1 ? undefined : index;
	};

	return {
		active: place(tab.activePaneId) ?? 0,
		group: group && {
			color: group.color,
			icon: group.icon,
			name: group.name,
		},
		layout: placesOf(tab, panes),
		look: {
			...(tab.avatar && { avatar: tab.avatar }),
			color: tab.color,
			icon: tab.icon,
			...(tab.isStarred && { isStarred: true }),
			name: tab.name,
		},
		panes,
		zoomed: place(tab.zoomedPaneId),
	};
};

/**
 * Takes a tab that comes from another window. Its panes get ids of this window: two
 * windows may have made the same one. The ones of a page keep theirs, that are of nobody
 * else.
 *
 * @param workspace - the workspace
 * @param transfer - the tab that arrives
 * @param newId - makes an id
 *
 * @returns the workspace with the tab on show, and the pane each one became, in order
 */
export const importTab = (
	workspace: Workspace,
	transfer: TabTransfer,
	newId: () => string,
): { panes: Pane[]; workspace: Workspace } => {
	const here = new Set(
		workspace.tabs.flatMap(({ panes: own }) => own).map(({ id }) => id),
	);
	const panes = transfer.panes.map((pane) => ({
		...pane,
		// the page of a pane is found by it, and goes on in this window
		id: pane.kind === 'browser' && !here.has(pane.id) ? pane.id : newId(),
		// a process that had ended is not what arrives: its terminal starts anew
		exitCode: undefined,
	}));

	if (panes.length === 0) return { panes, workspace };

	const wanted = transfer.group;
	const joined =
		wanted &&
		workspace.groups.find(
			({ color, name }) => name === wanted.name && color === wanted.color,
		);
	const group: TabGroup | undefined =
		joined ?? (wanted && { ...wanted, id: newId(), collapsed: false });
	const tab: Tab = {
		...transfer.look,
		activePaneId: (panes[transfer.active] ?? panes[0]).id,
		groupId: group?.id,
		id: panes[0].id,
		zoomedPaneId:
			transfer.zoomed === undefined
				? undefined
				: panes[transfer.zoomed]?.id,
		layout: layoutFrom(transfer.layout, panes),
		panes,
	};
	// a tab of a group goes after the last one of it
	const last = workspace.tabs.findLastIndex(
		({ groupId }) => group && groupId === group.id,
	);

	return {
		panes,
		workspace: {
			activeTabId: tab.id,
			groups:
				group && !joined
					? [...workspace.groups, group]
					: workspace.groups.map((other) =>
							// a tab that arrives is seen: its group opens
							other.id === group?.id
								? { ...other, collapsed: false }
								: other,
						),
			tabs:
				last === -1
					? [...workspace.tabs, tab]
					: workspace.tabs.toSpliced(last + 1, 0, tab),
		},
	};
};

const isPane = (value: unknown): value is Pane => {
	const pane = value as Partial<Pane> | null;

	return (
		typeof pane === 'object' &&
		pane !== null &&
		typeof pane.title === 'string' &&
		(pane.kind === 'agent' ||
			pane.kind === 'diff' ||
			pane.kind === 'document' ||
			pane.kind === 'flow' ||
			pane.kind === 'history' ||
			pane.kind === 'http' ||
			pane.kind === 'merge' ||
			(pane.kind === 'query' && pane.query !== undefined) ||
			(pane.kind === 'regex' && readRegex(pane.regex) !== undefined) ||
			(pane.kind === 'browser' &&
				(pane.url === '' || isWebUrl(pane.url))) ||
			pane.kind === 'terminal') &&
		typeof pane.launch === 'object' &&
		typeof pane.launch.command === 'string' &&
		Array.isArray(pane.launch.args)
	);
};

/**
 * Reads a tab another window sent.
 *
 * @param value - what arrived
 *
 * @returns the tab; nothing when it is not one
 */
export const readTransfer = (value: unknown): TabTransfer | undefined => {
	const given = value as Partial<TabTransfer> | null;

	if (typeof given !== 'object' || given === null) return undefined;
	if (!Array.isArray(given.panes)) return undefined;

	// a pane this window cannot hold is left out, and the rest of the tab arrives
	const panes = given.panes.filter(isPane);
	const isWhole = panes.length === given.panes.length;

	if (panes.length === 0) return undefined;

	const look = given.look ?? {};
	const group = given.group;

	return {
		// the places are told by where each pane is: with one left out, they are made anew
		active: isWhole && typeof given.active === 'number' ? given.active : 0,
		layout: readLayout(isWhole ? given.layout : undefined, panes.length),
		panes,
		zoomed:
			isWhole && typeof given.zoomed === 'number'
				? given.zoomed
				: undefined,
		group:
			group && typeof group.name === 'string' && isTabColor(group.color)
				? {
						color: group.color,
						icon: text(group.icon),
						name: group.name,
					}
				: undefined,
		look: {
			...(typeof look.avatar === 'string' && { avatar: look.avatar }),
			color: isTabColor(look.color) ? look.color : undefined,
			icon: typeof look.icon === 'string' ? look.icon : undefined,
			...(look.isStarred === true && { isStarred: true }),
			name: typeof look.name === 'string' ? look.name : undefined,
		},
	};
};

/** What a pane of a tab runs, where, and whether it still does. */
export interface PaneFacts {
	paneId: string;
	/** The program it was started with. */
	command: string;
	/** The code its process ended with, when the system gave one. */
	exitCode: number | null;
	/** The folder it is in, or the one it was started in. */
	folder: string | undefined;
	isEnded: boolean;
	kind: PaneKind;
	title: string;
}

/**
 * What is known of each pane of a tab, for the card that tells of it.
 *
 * @param tab - the tab
 *
 * @returns the facts of its panes, in their order
 */
export const tabFacts = (tab: Tab): PaneFacts[] =>
	tab.panes.map((pane) => ({
		paneId: pane.id,
		command: pane.launch.command,
		exitCode: pane.exitCode ?? null,
		folder: pane.document?.path ?? pane.cwd ?? pane.launch.cwd,
		isEnded: pane.exitCode !== undefined,
		kind: pane.kind,
		title: pane.title,
	}));
