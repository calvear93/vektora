import { atom, type Getter, type Setter } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import {
	dockPane,
	dockTab,
	focusPane,
	mainTab,
	popPane,
	type Tab,
	undockTab,
} from '../features/workspace/tabs.model.ts';
import { type DockTarget } from '../features/workspace/dock.store.ts';
import {
	restoredIdsAtom,
	tabsLayoutAtom,
	workspaceAtom,
} from '../features/workspace/workspace.store.ts';
import { type Config } from '../ipc/ipc.model.ts';
import { ipc } from '../ipc/ipc.ts';
import { configAtom, updateConfigAtom } from '../store/config.store.ts';
import {
	type BarHalf,
	type BarPlace,
	type Bars,
	clampWidth,
	DEFAULT_BARS,
	DEFAULT_LAYOUT,
	halvesOf,
	isViewId,
	type Layout,
	moveView,
	placeInBar,
	readBars,
	readLayout,
	renameInBars,
	showInBar,
	type Side,
	sideOf,
	SIDES,
	TABS_COLUMN_WIDTH,
	type ViewId,
} from './layout.model.ts';

/** Where each view lives: from the settings. */
export const layoutAtom = atom((get) =>
	readLayout(get(configAtom)?.window.layout),
);

const isMainWindow = ipc().window.label === 'main';

// a window a tab was taken out to starts with its bars closed: it is lighter, and it
// is about that tab. It keeps them apart from those of the main window
const keptBarsAtom = atomWithStorage<unknown>(
	isMainWindow ? 'vektora.bars' : 'vektora.bars.detached',
	isMainWindow
		? DEFAULT_BARS
		: { ...DEFAULT_BARS, right: { ...DEFAULT_BARS.right, open: false } },
);

/** The bars as the person left them; remembered. */
export const barsAtom = atom(
	(get) => renameInBars(readBars(get(keptBarsAtom)), get(restoredIdsAtom)),
	(_get, set, bars: Bars) => set(keptBarsAtom, bars),
);

/**
 * Keeps the bars with the ids their tabs have in this run. Those ids are new each time
 * the session is opened again, and only the ones of the run before are known: left as
 * they were kept, a tab would lose its bar the second time the app starts.
 */
export const keepRestoredBarsAtom = atom(null, (get, set) => {
	if (get(restoredIdsAtom).size > 0) set(keptBarsAtom, get(barsAtom));
});

const keptTabsColumnAtom = atomWithStorage<unknown>(
	'vektora.tabs-column',
	TABS_COLUMN_WIDTH,
);

/** How wide the column of the tabs is, when they are at the side; remembered. */
export const tabsColumnWidthAtom = atom(
	(get) => {
		const kept = get(keptTabsColumnAtom);

		return typeof kept === 'number' ? clampWidth(kept) : TABS_COLUMN_WIDTH;
	},
	(_get, set, width: number) => set(keptTabsColumnAtom, clampWidth(width)),
);

export interface SideBarState {
	/** What is in it, by halves: one, or two at once; none when it has nothing. */
	halves: BarHalf[];
	/** Whether it takes most of the window. */
	isLarge: boolean;
	isOpen: boolean;
	/** The views that live there, in their order. */
	views: ViewId[];
	/** Its width; the height of the one at the bottom. */
	width: number;
}

/** Each bar as it is drawn: what is in it, what it shows, whether it is open. */
export const sideBarsAtom = atom((get): Record<Side, SideBarState> => {
	const layout = get(layoutAtom);
	const bars = get(barsAtom);
	const { tabs } = get(workspaceAtom);
	const read = (side: Side): SideBarState => {
		const { isInviting, isLarge = false, open, width } = bars[side];
		const halves = halvesOf(
			[
				...layout[side],
				...tabs.flatMap(({ dock, id }) => (dock === side ? [id] : [])),
			],
			bars[side],
		);

		return {
			halves,
			isLarge,
			// one that is left with nothing closes; opened so, it says what goes there
			isOpen: open && (halves.length > 0 || Boolean(isInviting)),
			views: layout[side],
			width,
		};
	};

	return {
		bottom: read('bottom'),
		left: read('left'),
		right: read('right'),
	};
});

/** What the bars that are open show now: views, and tabs by their ids. */
export const shownInBarsAtom = atom((get) => {
	const bars = get(sideBarsAtom);

	return SIDES.filter((side) => bars[side].isOpen).flatMap((side) =>
		bars[side].halves.map(({ shown }) => shown),
	);
});

/** The tabs on show: the one among the tabs, and the ones in the bars. */
export const shownTabsAtom = atom((get): string[] => {
	const workspace = get(workspaceAtom);
	const shown = get(shownInBarsAtom);

	return workspace.tabs
		.filter(
			({ dock, id }) =>
				id === mainTab(workspace)?.id || (dock && shown.includes(id)),
		)
		.map(({ id }) => id);
});

/**
 * Whether the tabs are along the title bar: where the settings put them there. At
 * the side they have a column of their own, whatever the bars show.
 */
export const tabStripShownAtom = atom((get) => get(tabsLayoutAtom) === 'top');

/** The bar something is in: a view, or a tab taken to it. */
const barOf = (get: Getter, item: string): Side | undefined =>
	isViewId(item)
		? sideOf(get(layoutAtom), item)
		: get(workspaceAtom).tabs.find(({ id }) => id === item)?.dock;

/**
 * Writes the bars. The keyboard does not stay in a tab that is no longer on show: it
 * goes back to the one among the tabs.
 */
const setBars = (get: Getter, set: Setter, bars: Bars) => {
	set(barsAtom, bars);

	const workspace = get(workspaceAtom);
	const { activeTabId, tabs } = workspace;
	const active = tabs.find(({ id }) => id === activeTabId);

	if (active?.dock && !get(shownTabsAtom).includes(active.id))
		set(workspaceAtom, {
			...workspace,
			activeTabId: mainTab(workspace)?.id ?? null,
		});
};

/** Opens or closes a bar, on what it showed last. */
export const toggleBarAtom = atom(null, (get, set, side: Side) => {
	const bars = get(barsAtom);
	const isOpen = !get(sideBarsAtom)[side].isOpen;

	setBars(get, set, {
		...bars,
		[side]: {
			...bars[side],
			isInviting: isOpen && get(sideBarsAtom)[side].halves.length === 0,
			open: isOpen,
		},
	});
});

/** Shows a view or a tab in its bar, and opens the bar; a tab takes the keyboard. */
export const showItemAtom = atom(null, (get, set, item: string) => {
	const side = barOf(get, item);

	if (!side) return;

	const bars = get(barsAtom);

	setBars(get, set, { ...bars, [side]: showInBar(bars[side], item) });

	const tab = get(workspaceAtom).tabs.find(({ id }) => id === item);

	if (tab)
		set(workspaceAtom, focusPane(get(workspaceAtom), tab.activePaneId));
});

/** Shows a view, in its bar; closes the bar when it already shows it. */
export const toggleViewAtom = atom(null, (get, set, view: ViewId) => {
	if (get(shownInBarsAtom).includes(view))
		set(toggleBarAtom, sideOf(get(layoutAtom), view));
	else set(showItemAtom, view);
});

/** Sets the width of a bar; the height of the one at the bottom. */
export const resizeBarAtom = atom(
	null,
	(get, set, { side, width }: { side: Side; width: number }) => {
		const bars = get(barsAtom);

		set(barsAtom, {
			...bars,
			[side]: {
				...bars[side],
				isLarge: false,
				width: clampWidth(width, side),
			},
		});
	},
);

/** Has a bar take most of the window, or gives it back its size. */
export const enlargeBarAtom = atom(null, (get, set, side: Side) => {
	const bars = get(barsAtom);

	set(barsAtom, {
		...bars,
		[side]: { ...bars[side], isLarge: !bars[side].isLarge, open: true },
	});
});

const setLayout = (layout: Layout) => (config: Config) => ({
	...config,
	window: { ...config.window, layout },
});

/** Puts a view or a tab in a bar, at a place of it, and shows it there. */
export const placeInBarAtom = atom(
	null,
	async (
		get,
		set,
		{
			at,
			index,
			item,
			side,
		}: { item: string; side: Side; at?: BarPlace; index?: number },
	) => {
		const bars = get(barsAtom);

		// placed first: by the time it is in the bar, the bar knows where
		set(barsAtom, {
			...bars,
			[side]: placeInBar(
				bars[side],
				get(sideBarsAtom)[side].halves,
				item,
				at,
				index,
			),
		});

		if (!isViewId(item)) {
			set(workspaceAtom, dockTab(get(workspaceAtom), item, side));

			return;
		}

		const layout = get(layoutAtom);

		if (sideOf(layout, item) !== side)
			await set(
				updateConfigAtom,
				setLayout(moveView(layout, item, side)),
			);
	},
);

/** Moves a view to a bar, and shows it there. */
export const moveViewAtom = atom(
	null,
	(_get, set, { side, view }: { side: Side; view: ViewId }) =>
		set(placeInBarAtom, { item: view, side }),
);

/** Takes a tab out of its bar, back among the tabs. */
export const undockTabAtom = atom(null, (get, set, tabId: string) =>
	set(workspaceAtom, undockTab(get(workspaceAtom), tabId)),
);

/** What is carried by the pointer: a view, or a pane, alone in its tab or not. */
export type Carried = { paneId: string } | { view: ViewId };

/**
 * Leaves what was carried where it was let go: in a bar, on a pane, or among the
 * tabs. A pane that shares its tab gets one of its own first.
 */
export const dropCarriedAtom = atom(
	null,
	(get, set, carried: Carried, target: DockTarget) => {
		if ('view' in carried) {
			if (typeof target === 'object' && 'side' in target)
				void set(placeInBarAtom, { ...target, item: carried.view });

			return;
		}

		const { paneId } = carried;

		if (typeof target === 'object' && 'paneId' in target) {
			set(
				workspaceAtom,
				dockPane(
					get(workspaceAtom),
					paneId,
					target.paneId,
					target.zone,
				),
			);

			return;
		}

		const tabOf = (): Tab | undefined =>
			get(workspaceAtom).tabs.find(({ panes }) =>
				panes.some(({ id }) => id === paneId),
			);

		if (target === 'window') return;
		if ((tabOf()?.panes.length ?? 0) > 1)
			set(workspaceAtom, popPane(get(workspaceAtom), paneId));

		const tab = tabOf();

		if (!tab) return;
		if (typeof target === 'object')
			void set(placeInBarAtom, { ...target, item: tab.id });
		else if (tab.dock) set(undockTabAtom, tab.id);
	},
);

/** Puts every view back where it usually is, and every tab among the tabs. */
export const resetLayoutAtom = atom(null, async (get, set) => {
	const workspace = get(workspaceAtom);

	set(barsAtom, DEFAULT_BARS);
	set(workspaceAtom, {
		...workspace,
		activeTabId: mainTab(workspace)?.id ?? workspace.activeTabId,
		tabs: workspace.tabs.map((tab) =>
			tab.dock ? { ...tab, dock: undefined } : tab,
		),
	});
	await set(updateConfigAtom, setLayout(DEFAULT_LAYOUT));
});
