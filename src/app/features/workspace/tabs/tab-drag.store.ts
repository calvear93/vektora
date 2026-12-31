import { atom } from 'jotai';
import {
	assignTab,
	joinTabs,
	openTab,
	placeGroup,
	placeTab,
	styleTab,
	type TabColor,
	type TabGroup,
	type TabPlace,
	updateGroup,
	type Workspace,
} from '../tabs.model.ts';
import { workspaceAtom } from '../workspace.store.ts';

/** A tab or a group being dragged along the bar, and where it would go. */
export type TabDrag = { id: string; isLeaving?: boolean } & (
	| { kind: 'group'; place?: number }
	| {
			kind: 'tab';
			/** The folded group it is on: let go there, it goes in it, last. */
			into?: string;
			/** The tab it is held on, and the group the two make once it is let go. */
			joins?: { group: Omit<TabGroup, 'collapsed'>; onto: string };
			/** The folded group it is held on, which opens for it. */
			opened?: string;
			place?: TabPlace;
	  }
);

/** A tab of another window that is over this one. */
export interface IncomingTab {
	label: string;
	color?: TabColor;
	icon?: string;
	/** Where it would go; at the end when it is not over the tabs. */
	place?: TabPlace;
}

/** The tab of another window that is over this one; nothing while none is. */
export const incomingTabAtom = atom<IncomingTab | null>(null);

/** What the tab of another window is called here until it arrives. */
export const INCOMING = 'incoming-tab';

/** What is dragged along the bar of tabs; nothing while nothing is. */
export const tabDragAtom = atom<null | TabDrag>(null);

/**
 * The tabs with what is dragged where it would go.
 *
 * @param workspace - the tabs
 * @param drag - what is dragged
 *
 * @returns the tabs in that order; as they are when it has no place yet
 */
export const placeDragged = (
	workspace: Workspace,
	drag: null | TabDrag,
): Workspace => {
	if (drag?.kind === 'tab' && drag.joins)
		return joinTabs(
			workspace,
			drag.id,
			drag.joins.onto,
			drag.joins.group,
		);
	if (drag?.place === undefined) return workspace;

	return drag.kind === 'tab'
		? placeTab(
				// one that opened for it stays open only with it
				drag.opened && drag.place.groupId === drag.opened
					? updateGroup(workspace, drag.opened, { collapsed: false })
					: workspace,
				drag.id,
				drag.place,
			)
		: placeGroup(workspace, drag.id, drag.place);
};

/**
 * The tabs with the one of another window that is over this one, where it would go.
 *
 * @param workspace - the tabs
 * @param incoming - the other one
 *
 * @returns the tabs; the current one is the same
 */
export const withIncoming = (
	workspace: Workspace,
	{ color, icon, label, place }: IncomingTab,
): Workspace => {
	const { tabs } = openTab(workspace, {
		id: INCOMING,
		kind: 'terminal',
		launch: { args: [], command: '' },
		title: label,
	});
	const id = tabs.find(({ panes }) =>
		panes.some((pane) => pane.id === INCOMING),
	)!.id;
	const styled = styleTab({ ...workspace, tabs }, id, { color, icon });

	return place ? placeTab(styled, id, place) : styled;
};

/**
 * The tabs as the bar shows them: during a drag, with what is dragged where it would
 * go, and the group it is held on open. Nothing is changed until it is let go, so
 * calling it off leaves all as it was.
 */
export const shownWorkspaceAtom = atom((get) => {
	const drag = get(tabDragAtom);
	const incoming = get(incomingTabAtom);
	const workspace = placeDragged(get(workspaceAtom), drag);

	if (incoming) return withIncoming(workspace, incoming);

	return drag?.kind === 'tab' && drag.opened
		? updateGroup(workspace, drag.opened, { collapsed: false })
		: workspace;
});

/** Leaves what is dragged where it would go. */
export const dropDraggedAtom = atom(null, (get, set) => {
	const workspace = get(workspaceAtom);
	const drag = get(tabDragAtom);

	set(
		workspaceAtom,
		drag?.kind === 'tab' && drag.into
			? assignTab(workspace, drag.id, drag.into)
			: placeDragged(workspace, drag),
	);
});
