/**
 * What a bar can show, besides a tab taken to it. The column of the tabs is not one of them: at the side, they have a
 * column of their own (a layout kept from before, that names them, is read without).
 */
export const VIEW_IDS = ['files', 'http', 'data', 'agents', 'git'] as const;

export type ViewId = (typeof VIEW_IDS)[number];

/** The bars around what is worked on, as they are read: across, then under it. */
export const SIDES = ['left', 'bottom', 'right'] as const;

export type Side = (typeof SIDES)[number];

/** Where each view lives: the views of each bar, in the order they are offered. */
export type Layout = Record<Side, ViewId[]>;

/** One bar as the person left it. */
export interface BarState {
	open: boolean;
	/** Its width, in pixels; of the one at the bottom, its height. */
	width: number;
	/** What is in its second half, and what that half shows; none, it is whole. */
	beside?: { items: string[]; view?: string };
	/** Whether it takes most of the window: the one at the bottom. */
	isLarge?: boolean;
	/** Whether it was opened with nothing in it: it says what can go there. */
	isInviting?: boolean;
	/** The order of what is in it, where the person changed it. */
	order?: string[];
	/** What it shows, a view or a tab; the first thing in it when none. */
	view?: string;
}

export type Bars = Record<Side, BarState>;

/** One of the halves of a bar: what is in it, and which of it is on show. */
export interface BarHalf {
	items: string[];
	shown: string;
}

/**
 * Where something goes in a bar: to a half it has (`0`, `1`), or to a new half before
 * (`start`) or after (`end`) what is in it.
 */
export type BarPlace = 'end' | 'start' | 0 | 1;

export const DEFAULT_LAYOUT: Layout = {
	bottom: [],
	left: ['files', 'git', 'http', 'data'],
	right: ['agents'],
};

/** Where they were before the rail of icons: who goes back to that gets it back. */
export const FORMER_LAYOUT: Layout = {
	bottom: [],
	left: ['files', 'http', 'data'],
	right: ['agents', 'git'],
};

/** How wide the column of the tabs is at first. */
export const TABS_COLUMN_WIDTH = 248;

export const DEFAULT_BARS: Bars = {
	bottom: { open: false, width: 260 },
	// the files open when asked for: the tabs are already beside them
	left: { open: false, width: 272 },
	right: { open: true, width: 300 },
};

/** Where the tabs are: icons in a rail, a column with their names, or the title bar. */
export type TabsLayout = 'rail' | 'side' | 'top';

/** The narrowest and the widest a bar gets. */
export const BAR_WIDTH = { max: 640, min: 200 };

/** The lowest and the highest the bar at the bottom gets. */
export const BAR_HEIGHT = { max: 900, min: 120 };

export const isViewId = (value: unknown): value is ViewId =>
	VIEW_IDS.includes(value as ViewId);

/**
 * A layout out of what the settings hold: each view once, the ones the settings do
 * not name where they are by default.
 *
 * @param value - what the settings hold
 *
 * @returns a layout with every view in it
 */
export const readLayout = (value: unknown): Layout => {
	const given = (value ?? {}) as Partial<Record<Side, unknown>>;
	const seen = new Set<ViewId>();
	const read = (side: Side) =>
		(Array.isArray(given[side]) ? given[side] : []).filter(
			(view): view is ViewId => {
				if (!isViewId(view) || seen.has(view)) return false;

				seen.add(view);

				return true;
			},
		);
	const layout: Layout = {
		bottom: read('bottom'),
		left: read('left'),
		right: read('right'),
	};

	// a view the settings do not know yet: a new one, or a file written by hand
	for (const side of SIDES)
		for (const view of DEFAULT_LAYOUT[side])
			if (!seen.has(view)) layout[side].push(view);

	return layout;
};

/**
 * The bar a view lives in.
 *
 * @param layout - the layout
 * @param view - the view
 *
 * @returns its side
 */
export const sideOf = (layout: Layout, view: ViewId): Side =>
	SIDES.find((side) => layout[side].includes(view)) ?? 'left';

/**
 * Moves a view to a bar, at the end of it or before one of its views.
 *
 * @param layout - the layout
 * @param view - the view to move
 * @param side - the bar it goes to
 * @param index - its place there; the end when none
 *
 * @returns the layout with the view there
 */
export const moveView = (
	layout: Layout,
	view: ViewId,
	side: Side,
	index?: number,
): Layout => {
	const without = Object.fromEntries(
		SIDES.map((one) => [
			one,
			layout[one].filter((other) => other !== view),
		]),
	) as Layout;

	return {
		...without,
		[side]: without[side].toSpliced(index ?? without[side].length, 0, view),
	};
};

const unique = (items: readonly string[]) => [...new Set(items)];

/**
 * What a bar has in each of its halves, and what each one shows. What the person did
 * not place is after the rest, in the first one.
 *
 * @param items - what is in the bar: its views, and the tabs taken to it
 * @param state - the bar as the person left it
 *
 * @returns its halves: none when nothing is in it
 */
export const halvesOf = (
	items: readonly string[],
	{ beside, order = [], view }: BarState,
): BarHalf[] => {
	const second = unique(beside?.items ?? []).filter((item) =>
		items.includes(item),
	);
	const placed = unique(order).filter(
		(item) => items.includes(item) && !second.includes(item),
	);
	const rest = items.filter(
		(item) => !second.includes(item) && !placed.includes(item),
	);
	const half = (has: string[], shown: string | undefined): BarHalf[] =>
		has.length > 0
			? [
					{
						items: has,
						shown: shown && has.includes(shown) ? shown : has[0],
					},
				]
			: [];

	return [...half([...placed, ...rest], view), ...half(second, beside?.view)];
};

/** A bar with these halves, open. */
const withHalves = (
	state: BarState,
	[first, second]: ReadonlyArray<{ items: string[]; shown?: string }>,
): BarState => ({
	isLarge: state.isLarge,
	open: true,
	width: state.width,
	order: first?.items ?? [],
	view: first?.shown,
	...(second && { beside: { items: second.items, view: second.shown } }),
});

/**
 * Puts something in a bar, and shows it there.
 *
 * @param state - the bar as the person left it
 * @param halves - what it has now
 * @param item - a view or a tab, in this bar or not
 * @param at - the half it goes to
 * @param index - its place in it, as if it were not there; the end when none
 *
 * @returns the bar with it
 */
export const placeInBar = (
	state: BarState,
	halves: readonly BarHalf[],
	item: string,
	at: BarPlace = 0,
	index?: number,
): BarState => {
	const left = halves
		.map(({ items, shown }) => ({
			items: items.filter((other) => other !== item),
			shown,
		}))
		.filter(({ items }) => items.length > 0);
	const alone = { items: [item], shown: item };

	// a bar has two halves at most: a third goes to the one it was let go on
	if (at === 'start' && left.length === 1)
		return withHalves(state, [alone, left[0]]);
	if (at === 'end' && left.length === 1)
		return withHalves(state, [left[0], alone]);
	if (left.length === 0) return withHalves(state, [alone]);

	// the half it went to may be the only one left, once it is out of its own
	const to = Math.min(
		at === 'end' ? 1 : at === 'start' ? 0 : at,
		left.length - 1,
	);

	return withHalves(
		state,
		left.map((half, place) =>
			place === to
				? {
						items: half.items.toSpliced(
							index ?? half.items.length,
							0,
							item,
						),
						shown: item,
					}
				: half,
		),
	);
};

/**
 * Shows something that is in a bar, in its half, and opens the bar.
 *
 * @param state - the bar as the person left it
 * @param item - the view or the tab
 *
 * @returns the bar showing it
 */
export const showInBar = (state: BarState, item: string): BarState =>
	state.beside?.items.includes(item)
		? { ...state, open: true, beside: { ...state.beside, view: item } }
		: { ...state, open: true, view: item };

/**
 * Keeps the size of a bar within what it can be.
 *
 * @param width - the width asked for; the height, for the one at the bottom
 * @param side - the bar
 *
 * @returns a size that bar can have
 */
export const clampWidth = (width: number, side: Side = 'left') => {
	const { max, min } = side === 'bottom' ? BAR_HEIGHT : BAR_WIDTH;

	return Math.round(Math.min(max, Math.max(min, width)));
};

const text = (value: unknown) =>
	typeof value === 'string' && value ? value : undefined;
const texts = (value: unknown) =>
	(Array.isArray(value) ? value : []).flatMap((item) => text(item) ?? []);

/**
 * The bars as the browser kept them, mended: a bar that lost a field takes the
 * usual one.
 *
 * @param value - what was kept
 *
 * @returns the bars
 */
export const readBars = (value: unknown): Bars => {
	const given = (value ?? {}) as Partial<Record<Side, Partial<BarState>>>;
	const read = (side: Side): BarState => {
		const kept = given[side];
		const beside = texts(kept?.beside?.items);

		return {
			view: text(kept?.view),
			open:
				typeof kept?.open === 'boolean'
					? kept.open
					: DEFAULT_BARS[side].open,
			width:
				typeof kept?.width === 'number'
					? clampWidth(kept.width, side)
					: DEFAULT_BARS[side].width,
			...(kept?.order && { order: texts(kept.order) }),
			...(beside.length > 0 && {
				beside: { items: beside, view: text(kept?.beside?.view) },
			}),
			...(kept?.isLarge === true && { isLarge: true }),
			...(kept?.isInviting === true && { isInviting: true }),
		};
	};

	return {
		bottom: read('bottom'),
		left: read('left'),
		right: read('right'),
	};
};

/**
 * Gives the tabs of the bars the ids they have in this run.
 *
 * @param bars - the bars
 * @param ids - the id each tab has now, by the one it had
 *
 * @returns the bars; the same ones when no tab of theirs has another
 */
export const renameInBars = (
	bars: Bars,
	ids: ReadonlyMap<string, string>,
): Bars => {
	if (ids.size === 0) return bars;

	const now = (item: string) => ids.get(item) ?? item;
	const rename = ({ beside, order, view, ...state }: BarState): BarState => ({
		...state,
		view: view && now(view),
		...(order && { order: order.map(now) }),
		...(beside && {
			beside: {
				items: beside.items.map(now),
				view: beside.view && now(beside.view),
			},
		}),
	});

	return {
		bottom: rename(bars.bottom),
		left: rename(bars.left),
		right: rename(bars.right),
	};
};
