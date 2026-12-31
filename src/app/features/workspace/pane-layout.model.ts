/*
 * How the panes of a tab share its space: a tree of splits. A leaf is a pane; a
 * split puts two parts side by side (a row) or one over the other (a column).
 */

/** A split of the space of a tab between two parts. */
export interface Split<Leaf> {
	/** `row`: side by side; `column`: one over the other. */
	direction: 'column' | 'row';
	/** The part at the start: the left one, or the upper one. */
	first: Layout<Leaf>;
	second: Layout<Leaf>;
}

/** The space of a tab: one pane, or a split of it. */
export type Layout<Leaf> = Leaf | Split<Leaf>;

/** The layout of a tab, by the ids of its panes. */
export type PaneLayout = Layout<string>;

/** Where a pane lands on another: at one of its edges, or in its place. */
export type Zone = 'bottom' | 'center' | 'left' | 'right' | 'top';

/** The edges of a pane, where another one can be put beside it. */
export type Edge = Exclude<Zone, 'center'>;

export const ZONES: readonly Zone[] = [
	'top',
	'left',
	'center',
	'right',
	'bottom',
];

const isSplit = <Leaf>(layout: Layout<Leaf>): layout is Split<Leaf> =>
	typeof layout === 'object' && layout !== null && 'direction' in layout;

/**
 * The panes of a layout, in the order they are read: from the start to the end.
 *
 * @param layout - the layout
 *
 * @returns its leaves
 */
export const leaves = <Leaf>(layout: Layout<Leaf>): Leaf[] =>
	isSplit(layout)
		? [...leaves(layout.first), ...leaves(layout.second)]
		: [layout];

/**
 * The layout of panes that were never arranged: side by side, in their order.
 *
 * @param ids - the panes
 *
 * @returns the layout; nothing for no pane
 */
export const rowOf = <Leaf>(ids: readonly Leaf[]): Layout<Leaf> | undefined =>
	ids.reduce<Layout<Leaf> | undefined>(
		(layout, id) =>
			layout === undefined
				? id
				: { direction: 'row', first: layout, second: id },
		undefined,
	);

/**
 * Changes the leaves of a layout: ids into places, places into ids.
 *
 * @param layout - the layout
 * @param change - what each leaf becomes
 *
 * @returns the same layout with other leaves
 */
export const mapLeaves = <From, To>(
	layout: Layout<From>,
	change: (leaf: From) => To,
): Layout<To> =>
	isSplit(layout)
		? {
				direction: layout.direction,
				first: mapLeaves(layout.first, change),
				second: mapLeaves(layout.second, change),
			}
		: change(layout);

/**
 * Puts a pane at an edge of another: that one gives it half of its space.
 *
 * @param layout - the layout
 * @param target - the pane that shares its space
 * @param leaf - the pane that arrives
 * @param edge - the edge of the target it takes
 *
 * @returns the layout with it; the same one when the target is not in it
 */
export const insertLeaf = <Leaf>(
	layout: Layout<Leaf>,
	target: Leaf,
	leaf: Leaf,
	edge: Edge,
): Layout<Leaf> => {
	if (isSplit(layout))
		return {
			...layout,
			first: insertLeaf(layout.first, target, leaf, edge),
			second: insertLeaf(layout.second, target, leaf, edge),
		};
	if (layout !== target) return layout;

	const isBefore = edge === 'left' || edge === 'top';

	return {
		direction: edge === 'left' || edge === 'right' ? 'row' : 'column',
		first: isBefore ? leaf : target,
		second: isBefore ? target : leaf,
	};
};

/**
 * Takes a pane out: what it shared its space with takes all of it.
 *
 * @param layout - the layout
 * @param leaf - the pane that leaves
 *
 * @returns the layout without it; nothing when it was its only pane
 */
export const removeLeaf = <Leaf>(
	layout: Layout<Leaf>,
	leaf: Leaf,
): Layout<Leaf> | undefined => {
	if (!isSplit(layout)) return layout === leaf ? undefined : layout;

	const first = removeLeaf(layout.first, leaf);
	const second = removeLeaf(layout.second, leaf);

	if (first === undefined) return second;
	if (second === undefined) return first;

	return { ...layout, first, second };
};

/**
 * Moves a pane onto another of the same layout: to one of its edges, or to its place
 * (the two then swap).
 *
 * @param layout - the layout
 * @param leaf - the pane that moves
 * @param target - the pane it is dropped on
 * @param zone - where on it
 *
 * @returns the layout with the pane moved
 */
export const moveLeaf = <Leaf>(
	layout: Layout<Leaf>,
	leaf: Leaf,
	target: Leaf,
	zone: Zone,
): Layout<Leaf> => {
	const all = leaves(layout);

	if (leaf === target || !all.includes(leaf) || !all.includes(target))
		return layout;
	if (zone === 'center')
		return mapLeaves(layout, (other) => {
			if (other === leaf) return target;

			return other === target ? leaf : other;
		});

	const without = removeLeaf(layout, leaf);

	return without === undefined
		? layout
		: insertLeaf(without, target, leaf, zone);
};

/**
 * Moves a pane to an edge of the whole tab: it takes half of it, and the other
 * panes share the other half as they were.
 *
 * @param layout - the layout
 * @param leaf - the pane that moves
 * @param edge - the edge of the tab it takes
 *
 * @returns the layout with the pane at that edge
 */
export const sendLeaf = <Leaf>(
	layout: Layout<Leaf>,
	leaf: Leaf,
	edge: Edge,
): Layout<Leaf> => {
	const rest = leaves(layout).includes(leaf)
		? removeLeaf(layout, leaf)
		: undefined;

	if (rest === undefined) return layout;

	const isBefore = edge === 'left' || edge === 'top';

	return {
		direction: edge === 'left' || edge === 'right' ? 'row' : 'column',
		first: isBefore ? leaf : rest,
		second: isBefore ? rest : leaf,
	};
};

/**
 * Reads a layout kept by the places of its panes, trusting nothing of it: every pane
 * has to be in it once, and nothing else.
 *
 * @param value - what was kept
 * @param count - how many panes there are
 *
 * @returns the layout; nothing when it is not one for those panes
 */
export const readLayout = (
	value: unknown,
	count: number,
): Layout<number> | undefined => {
	const read = (node: unknown, depth: number): Layout<number> | undefined => {
		if (typeof node === 'number')
			return Number.isInteger(node) && node >= 0 && node < count
				? node
				: undefined;
		// deeper than the panes there can be: not a layout of them
		if (typeof node !== 'object' || node === null || depth > count)
			return undefined;

		const { direction, first, second } = node as Record<string, unknown>;
		const start = read(first, depth + 1);
		const end = read(second, depth + 1);

		if (
			(direction !== 'row' && direction !== 'column') ||
			start === undefined ||
			end === undefined
		)
			return undefined;

		return { direction, first: start, second: end };
	};
	const layout = read(value, 0);

	if (layout === undefined) return undefined;

	const found = leaves(layout);

	return found.length === count && new Set(found).size === count
		? layout
		: undefined;
};

/** A box of the page, as an element measures itself. */
export interface Box {
	height: number;
	left: number;
	top: number;
	width: number;
}

/** How far in from an edge of a pane the pointer still means that edge. */
const EDGE_SHARE = 0.28;

/** How much further the pointer goes before what it means changes. */
const HOLD = 0.05;

/**
 * Where on a pane the pointer is: near one of its edges, or in its middle.
 *
 * @param box - the pane
 * @param x - the pointer, across
 * @param y - the pointer, down
 * @param current - the zone it was in: it holds a little past its limits, so that a
 * hand that trembles there does not go from one to the other
 *
 * @returns the zone
 */
export const zoneAt = (
	box: Box,
	x: number,
	y: number,
	current?: Zone,
): Zone => {
	const across = (x - box.left) / box.width;
	const down = (y - box.top) / box.height;
	const away = {
		bottom: 1 - down,
		left: across,
		right: 1 - across,
		top: down,
	};
	const nearest = (['left', 'right', 'top', 'bottom'] as const).reduce(
		(one, other) => (away[other] < away[one] ? other : one),
	);

	if (current === 'center')
		return away[nearest] > EDGE_SHARE - HOLD ? 'center' : nearest;
	if (
		current &&
		away[current] <= EDGE_SHARE + HOLD &&
		away[current] <= away[nearest] + HOLD
	)
		return current;

	return away[nearest] > EDGE_SHARE ? 'center' : nearest;
};

/**
 * The part of a pane a zone stands for: the half at that edge, or all of it.
 *
 * @param box - the pane
 * @param zone - the zone
 *
 * @returns the box a pane dropped there would take
 */
export const zoneBox = (box: Box, zone: Zone): Box => {
	const half = { height: box.height / 2, width: box.width / 2 };

	if (zone === 'left') return { ...box, width: half.width };
	if (zone === 'right')
		return { ...box, left: box.left + half.width, width: half.width };
	if (zone === 'top') return { ...box, height: half.height };
	if (zone === 'bottom')
		return { ...box, height: half.height, top: box.top + half.height };

	return box;
};
