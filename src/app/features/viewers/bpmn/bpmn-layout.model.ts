import { type Point } from '../shell/view.model.ts';

/** What is placed: how large it is, and the room what goes with it takes. */
export interface LayoutItem {
	id: string;
	/** How far from its middle it goes, up and down, with what is drawn beside it. */
	above: number;
	below: number;
	/** The band it is in, from 0. */
	lane: number;
	/** How wide its column has to be, with what is drawn beside it. */
	room: number;
	width: number;
}

/** What joins two items. */
export interface LayoutEdge {
	id: string;
	/** The room its name takes, zero with none. */
	label: { height: number; width: number };
	source: string;
	target: string;
	/**
	 * Where it leaves from when it goes down from under its source, from the centre of it,
	 * and how far it goes before it turns.
	 */
	drop?: Point & { reach: number };
}

/** An edge, placed. */
export interface PlacedEdge {
	points: Point[];
	/** The middle of the upper edge of its name. */
	label?: Point;
}

export interface Layout {
	/** The centre of each item. */
	centres: Map<string, Point>;
	edges: Map<string, PlacedEdge>;
	height: number;
	/** The bands, one under the other. */
	lanes: { height: number; y: number }[];
	width: number;
}

/** The room between two items of a column, and around all of them. */
const ROW_GAP = 28;
const MARGIN = 24;

/** The least room between two columns, and between two edges that turn in it. */
const COLUMN_GAP = 52;
const TRACK_GAP = 12;

/** How much lower than an item what comes from under it would like to be. */
const UNDER = 110;

/** The least height of a band. */
const LANE_HEIGHT = 100;

/** The widest a row of items that nothing joins gets before the next one begins. */
const LOOSE_WIDTH = 900;

/** How many places edges may pass by: past them, an edge goes straight to its target. */
const MOST_PASSES = 20_000;

/** An item, or the place where an edge passes by a column. */
interface Slot {
	id: string;
	above: number;
	below: number;
	column: number;
	lane: number;
	next: Slot[];
	previous: Slot[];
	room: number;
	width: number;
	/** The middle of it, from the middle of its band. */
	y: number;
	/** Whether all that comes to it goes down from under something: it goes lower than it. */
	isUnder?: boolean;
}

/** An edge that goes forward, by the slots it goes through. */
interface Chain {
	edge: LayoutEdge;
	slots: Slot[];
}

const mean = (values: number[]) =>
	values.reduce((sum, value) => sum + value, 0) / values.length;

const groupBy = <Value, Key>(
	values: Iterable<Value>,
	key: (value: Value) => Key,
) => {
	const groups = new Map<Key, Value[]>();

	for (const value of values) {
		const group = groups.get(key(value));

		if (group) group.push(value);
		else groups.set(key(value), [value]);
	}

	return groups;
};

// the edges that go back to where the flow comes from: they do not count for the columns
const findReturns = (items: LayoutItem[], edges: LayoutEdge[]) => {
	const leaving = groupBy(edges, ({ source }) => source);
	const reached = new Set(edges.map(({ target }) => target));
	const state = new Map<string, 'done' | 'open'>();
	const returns = new Set<LayoutEdge>();
	// what nothing comes to is where a flow begins
	const starts = [
		...items.filter(({ id }) => !reached.has(id)),
		...items.filter(({ id }) => reached.has(id)),
	];

	for (const { id: start } of starts) {
		if (state.has(start)) continue;

		const path = [{ id: start, next: 0 }];

		state.set(start, 'open');

		while (path.length > 0) {
			const step = path.at(-1)!;
			const edge = leaving.get(step.id)?.[step.next++];

			if (!edge) {
				state.set(step.id, 'done');
				path.pop();
			} else if (state.get(edge.target) === 'open') returns.add(edge);
			else if (!state.has(edge.target)) {
				state.set(edge.target, 'open');
				path.push({ id: edge.target, next: 0 });
			}
		}
	}

	return returns;
};

// the column of each item: one past the furthest of what comes to it
const findColumns = (items: LayoutItem[], edges: LayoutEdge[]) => {
	const columns = new Map(items.map(({ id }) => [id, 0]));
	const pending = new Map(items.map(({ id }) => [id, 0]));
	const leaving = groupBy(edges, ({ source }) => source);

	for (const { target } of edges)
		pending.set(target, pending.get(target)! + 1);

	const ready = items
		.map(({ id }) => id)
		.filter((id) => pending.get(id) === 0);

	// what is ready grows while it is gone through
	for (const id of ready)
		for (const { target } of leaving.get(id) ?? []) {
			const left = pending.get(target)! - 1;

			columns.set(
				target,
				Math.max(columns.get(target)!, columns.get(id)! + 1),
			);
			pending.set(target, left);

			if (left === 0) ready.push(target);
		}

	return columns;
};

const join = (from: Slot, to: Slot, isUnder: boolean) => {
	to.isUnder = isUnder && (to.previous.length === 0 || to.isUnder);
	from.next.push(to);
	to.previous.push(from);
};

// an edge that passes by columns has a place of its own in each: it crosses no item
const chainEdges = (
	edges: LayoutEdge[],
	slots: Map<string, Slot>,
): { chains: Chain[]; passes: Slot[] } => {
	const passes: Slot[] = [];
	const chains = edges.map((edge): Chain => {
		const source = slots.get(edge.source)!;
		const target = slots.get(edge.target)!;
		const chain = [source];
		const isUnder = edge.drop !== undefined;
		const isFar =
			target.column - source.column + passes.length > MOST_PASSES;

		for (
			let column = source.column + 1;
			column < target.column && !isFar;
			column++
		) {
			const pass: Slot = {
				id: `${edge.id}>${column}`,
				below: 4,
				column,
				lane: source.lane,
				next: [],
				previous: [],
				room: 0,
				width: 0,
				y: 0,
				above:
					4 + (column === source.column + 1 ? edge.label.height : 0),
			};

			join(chain.at(-1)!, pass, isUnder && chain.length === 1);
			passes.push(pass);
			chain.push(pass);
		}

		join(chain.at(-1)!, target, isUnder && chain.length === 1);

		return { edge, slots: [...chain, target] };
	});

	return { chains, passes };
};

// the order of the slots of each column: each beside what it is joined to
const orderColumns = (columns: Slot[][]) => {
	const places = new Map<Slot, number>();
	const note = (column: Slot[]) => {
		for (const [index, slot] of column.entries()) places.set(slot, index);
	};
	const sweep = (column: Slot[], side: 'next' | 'previous') => {
		const wanted = new Map(
			column.map((slot) => [
				slot,
				slot[side].length > 0
					? mean(slot[side].map((other) => places.get(other)!)) +
						(slot.isUnder ? 0.4 : 0)
					: places.get(slot)!,
			]),
		);

		column.sort(
			(a, b) => a.lane - b.lane || wanted.get(a)! - wanted.get(b)!,
		);
		note(column);
	};

	for (const column of columns) note(column);

	for (let round = 0; round < 4; round++) {
		for (const column of columns) sweep(column, 'previous');
		for (const column of columns.toReversed()) sweep(column, 'next');
	}
};

/**
 * Places what goes one under the other as near as it can be to where each would like to
 * be, with none over the next: those that would touch move together.
 *
 * @param slots - what is placed, in its order; the `y` of each is written
 * @param wanted - where each would like its middle
 */
const spread = (slots: Slot[], wanted: number[]) => {
	const offsets: number[] = [];
	const blocks: { count: number; sum: number }[] = [];
	let offset = 0;

	for (const [index, slot] of slots.entries()) {
		if (index > 0) offset += slots[index - 1].below + ROW_GAP + slot.above;

		offsets.push(offset);

		let block = { count: 1, sum: wanted[index] - offset };

		for (
			let last = blocks.at(-1);
			last && last.sum / last.count > block.sum / block.count;
			last = blocks.at(-1)
		) {
			block = {
				count: last.count + block.count,
				sum: last.sum + block.sum,
			};
			blocks.pop();
		}

		blocks.push(block);
	}

	let index = 0;

	for (const { count, sum } of blocks)
		for (const end = index + count; index < end; index++)
			slots[index].y = sum / count + offsets[index];
};

const placeRows = (columns: Slot[][]) => {
	const groups = columns.map((column) => [
		...groupBy(column, ({ lane }) => lane).values(),
	]);
	const settle = (side: 'next' | 'previous', all: Slot[][][]) => {
		for (const slots of all.flat()) {
			const wanted = slots.map((slot) => {
				const near = slot[side].filter(
					({ lane }) => lane === slot.lane,
				);

				if (near.length === 0) return slot.y;

				return (
					mean(near.map(({ y }) => y)) +
					(slot.isUnder && side === 'previous' ? UNDER : 0)
				);
			});

			spread(slots, wanted);
		}
	};

	settle('previous', groups);
	settle('next', groups.toReversed());
	settle('previous', groups);
};

// the bands, from how far up and down what is in each goes: the `y` of a slot is then
// from the top of the whole
const stackLanes = (slots: Slot[], count: number) => {
	const lanes: Layout['lanes'] = [];
	const byLane = groupBy(slots, ({ lane }) => lane);
	let top = 0;

	for (let lane = 0; lane < count; lane++) {
		const inside = byLane.get(lane) ?? [];
		let first = Number.POSITIVE_INFINITY;
		let last = Number.NEGATIVE_INFINITY;

		for (const { above, below, y } of inside) {
			first = Math.min(first, y - above);
			last = Math.max(last, y + below);
		}

		const taken = inside.length > 0 ? last - first : 0;
		const height = Math.max(LANE_HEIGHT, taken + 2 * MARGIN);

		for (const slot of inside) slot.y += top + (height - taken) / 2 - first;

		lanes.push({ height, y: top });
		top += height;
	}

	return lanes;
};

// what turns together: the edges of a slot, but for each of those that go down from it
const turnKey = (slot: Slot, { drop }: LayoutEdge, isFirst: boolean) =>
	isFirst && drop ? `${slot.id} ${drop.x}` : slot.id;

// how far from the last column each edge turns
const findTracks = (chains: Chain[], columns: number) => {
	const tracks = Array.from(
		{ length: columns },
		() => new Map<string, number>(),
	);

	for (const { edge, slots } of chains)
		for (const [index, slot] of slots.slice(0, -1).entries()) {
			const gap = tracks[slot.column];
			const turns =
				Math.abs(slot.y - slots[index + 1].y) > 0.5 ||
				(index === 0 && edge.drop !== undefined);

			const key = turnKey(slot, edge, index === 0);

			if (turns && !gap.has(key)) gap.set(key, gap.size);
		}

	return tracks;
};

// a point in the middle of a straight line says nothing
const straighten = (points: Point[]) =>
	points.filter((point, index) => {
		const before = points[index - 1];
		const after = points[index + 1];

		if (!before || !after) return true;

		return !(
			(before.x === point.x && point.x === after.x) ||
			(before.y === point.y && point.y === after.y)
		);
	});

const LOOSE_GAP = 32;

// what nothing joins goes in rows of its own, under the flow of its band
const placeLoose = (loose: LayoutItem[], from: number) => {
	const places: { item: LayoutItem; x: number; y: number }[] = [];
	let x = MARGIN;
	let y = from;
	let height = 0;

	for (const item of loose) {
		if (x > MARGIN && x + item.room > LOOSE_WIDTH) {
			x = MARGIN;
			y += height + ROW_GAP;
			height = 0;
		}

		places.push({ item, x: x + item.room / 2, y: y + item.above });
		x += item.room + LOOSE_GAP;
		height = Math.max(height, item.above + item.below);
	}

	return { bottom: y + height, places, right: x };
};

/**
 * Places a flow that has no drawing of its own: from left to right, each item in the
 * column after what comes to it, and in the band it belongs to. What goes back turns
 * under all of it. The same flow always gets the same places.
 *
 * @param items - what is placed
 * @param edges - what joins it; one whose ends are not among the items is left out
 * @param laneCount - how many bands there are
 *
 * @returns where everything goes, from a corner at zero
 */
export const layoutFlow = (
	items: LayoutItem[],
	edges: LayoutEdge[],
	laneCount = 1,
): Layout => {
	const known = new Set(items.map(({ id }) => id));
	const inside = edges.filter(
		({ source, target }) => known.has(source) && known.has(target),
	);
	const joined = new Set(
		inside.flatMap(({ source, target }) => [source, target]),
	);
	// with no flow at all, what there is goes one after the other
	const flowing = items.filter(({ id }) => joined.has(id));
	const loose = items.filter(({ id }) => !joined.has(id));
	const returns = findReturns(flowing, inside);
	const forward = inside.filter((edge) => !returns.has(edge));
	const columnOf = findColumns(flowing, forward);
	const slots = new Map(
		flowing.map((item): [string, Slot] => [
			item.id,
			{
				id: item.id,
				above: item.above,
				below: item.below,
				column: columnOf.get(item.id)!,
				lane: item.lane,
				next: [],
				previous: [],
				room: item.room,
				width: item.width,
				y: 0,
			},
		]),
	);
	const { chains, passes } = chainEdges(forward, slots);
	const all = [...slots.values(), ...passes];
	const byColumn = groupBy(all, ({ column }) => column);
	const columns = Array.from(
		{ length: byColumn.size },
		(_, index) => byColumn.get(index) ?? [],
	);

	orderColumns(columns);
	placeRows(columns);

	const looseSlots = [...groupBy(loose, ({ lane }) => lane)].flatMap(
		([lane, group]) => {
			const bottom = all
				.filter((slot) => slot.lane === lane)
				.reduce(
					(most, { below, y }) => Math.max(most, y + below + ROW_GAP),
					0,
				);

			return placeLoose(group, bottom).places.map(({ item, x, y }) => ({
				slot: { ...item, column: -1, next: [], previous: [], y },
				x,
			}));
		},
	);
	const lanes = stackLanes(
		[...all, ...looseSlots.map(({ slot }) => slot)],
		laneCount,
	);

	// from left to right: the columns, and between them the room their edges turn in
	const tracks = findTracks(chains, columns.length);
	const lefts: number[] = [];
	const rights: number[] = [];
	const labels = Array.from({ length: columns.length }, () => 0);

	for (const { edge, slots: chain } of chains)
		labels[chain[0].column] = Math.max(
			labels[chain[0].column],
			edge.label.width,
		);

	const turned = (gap: number) =>
		tracks[gap].size > 0 ? 16 + (tracks[gap].size - 1) * TRACK_GAP : 0;

	let x = MARGIN + (returns.size > 0 ? MARGIN : 0);

	for (const [index, column] of columns.entries()) {
		lefts.push(x);
		x += Math.max(...column.map(({ room }) => room));
		rights.push(x);
		x += Math.max(
			COLUMN_GAP,
			turned(index) + (labels[index] > 0 ? labels[index] + 26 : 30),
		);
	}

	const centres = new Map<string, Point>();
	const xOf = (slot: Slot) => (lefts[slot.column] + rights[slot.column]) / 2;

	for (const slot of slots.values())
		centres.set(slot.id, { x: xOf(slot), y: slot.y });
	for (const { slot, x: place } of looseSlots)
		centres.set(slot.id, { x: place, y: slot.y });

	const placed = new Map<string, PlacedEdge>();

	for (const { edge, slots: chain } of chains) {
		const [source, ...rest] = chain;
		const target = chain.at(-1)!;
		const start = {
			x: xOf(source) + (edge.drop?.x ?? source.width / 2),
			y: source.y + (edge.drop?.y ?? 0),
		};
		const points = [start];
		let y = start.y;

		if (edge.drop) {
			y += edge.drop.reach;
			points.push({ x: start.x, y });
		}

		for (const [index, slot] of rest.entries()) {
			const from = chain[index];
			const track = tracks[from.column].get(
				turnKey(from, edge, index === 0),
			);
			const turn = rights[from.column] + 16 + (track ?? 0) * TRACK_GAP;

			if (Math.abs(slot.y - y) > 0.5)
				points.push({ x: turn, y }, { x: turn, y: slot.y });

			y = slot.y;
		}

		points.push({ x: xOf(target) - target.width / 2, y: target.y });

		const right = lefts[source.column + 1] - 14;

		placed.set(edge.id, {
			points: straighten(points),
			...(edge.label.width > 0 && {
				label: {
					x: right - edge.label.width / 2,
					y: rest[0].y - edge.label.height - 3,
				},
			}),
		});
	}

	const bottom = lanes.at(-1)!;
	let below = bottom.y + bottom.height - MARGIN / 2;

	for (const edge of returns) {
		const source = slots.get(edge.source)!;
		const target = slots.get(edge.target)!;
		const start = {
			x: xOf(source) + (edge.drop?.x ?? source.width / 2),
			y: source.y + (edge.drop?.y ?? 0),
		};
		const right = edge.drop ? start.x : rights[source.column] + 8;
		const left = lefts[target.column] - 16;

		below += edge.label.height;
		placed.set(edge.id, {
			points: straighten([
				start,
				{ x: right, y: start.y },
				{ x: right, y: below },
				{ x: left, y: below },
				{ x: left, y: target.y },
				{ x: xOf(target) - target.width / 2, y: target.y },
			]),
			...(edge.label.width > 0 && {
				label: {
					x: (left + right) / 2,
					y: below - edge.label.height - 3,
				},
			}),
		});
		below += TRACK_GAP + 4;
	}

	if (returns.size > 0) bottom.height = below + MARGIN / 2 - bottom.y;

	return {
		centres,
		edges: placed,
		height: bottom.y + bottom.height,
		lanes,
		width: Math.max(
			(rights.at(-1) ?? 0) + MARGIN,
			...looseSlots.map(
				({ slot, x: place }) => place + slot.room / 2 + MARGIN,
			),
			2 * MARGIN,
		),
	};
};
