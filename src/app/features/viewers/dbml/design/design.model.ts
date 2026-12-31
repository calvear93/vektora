import { type IconName } from '#libs/ui-core';
import { type Point } from '../../shell/view.model.ts';
import { type BoxKind, type DbmlEdit } from '../dbml.edit.ts';
import {
	type DbColumn,
	type DbLayout,
	type DbRef,
	type DbRefKind,
	type DbSchema,
	type DbTable,
	HEADER_HEIGHT,
	ROW_HEIGHT,
	type TableBox,
} from '../dbml.model.ts';

/** The colours offered, by name: they are read on a light and on a dark ground. */
export const PALETTE = {
	blue: '#2e62c9',
	purple: '#7a56c8',
	pink: '#c93a79',
	orange: '#b9560a',
	green: '#1e8449',
	sky: '#0d7fa8',
	gray: '#5f6168',
} as const;

export type PaletteName = keyof typeof PALETTE;

/** What can be drawn: its icon, and the colour it has until it is given another. */
export const BOX_LOOKS: Record<BoxKind, { color: string; icon: IconName }> = {
	table: { color: PALETTE.blue, icon: 'table' },
	view: { color: PALETTE.sky, icon: 'eye' },
	function: { color: PALETTE.orange, icon: 'square-function' },
	procedure: { color: PALETTE.purple, icon: 'settings' },
	trigger: { color: PALETTE.pink, icon: 'zap' },
	sequence: { color: PALETTE.gray, icon: 'list' },
	type: { color: PALETTE.green, icon: 'braces' },
	enum: { color: PALETTE.green, icon: 'list-checks' },
	note: { color: PALETTE.gray, icon: 'file-text' },
};

/** The ones there is a button for; the menu of the ground has them all. */
export const ON_BAR: readonly BoxKind[] = [
	'table',
	'view',
	'procedure',
	'function',
	'type',
	'note',
];

export const kindOf = (table: DbTable): BoxKind => table.kind ?? 'table';

/** What is chosen: some boxes, a column of one, or a relation. */
export interface Selection {
	ids: readonly string[];
	column?: string;
	/** The relation, by `refKey`. */
	ref?: string;
}

export const NOTHING_CHOSEN: Selection = { ids: [] };

/** What a relation is known by while its text changes: its two ends. */
export const refKey = ({ from, to }: DbRef) =>
	`${from.table}\n${from.column}\n${to.table}\n${to.column}`;

/** Where the boxes are on, when they are not held elsewhere. */
export const GRID = 10;

/** How near an edge of another box takes the one that is carried, in the diagram. */
const NEAR = 6;

/** A line that says that two boxes are in line. */
export interface Guide {
	at: number;
	axis: 'x' | 'y';
	from: number;
	to: number;
}

type Edges = Pick<TableBox, 'height' | 'width' | 'x' | 'y'>;

const nearest = (
	own: readonly number[],
	others: readonly Edges[],
	edgesOf: (box: Edges) => readonly number[],
) => {
	let found: { at: number; box: Edges; by: number } | undefined;

	for (const box of others)
		for (const at of edgesOf(box))
			for (const edge of own) {
				const by = at - edge;

				if (
					Math.abs(by) <= NEAR &&
					(!found || Math.abs(by) < Math.abs(found.by))
				)
					found = { at, box, by };
			}

	return found;
};

const onGrid = (value: number) => Math.round(value / GRID) * GRID;

/**
 * Where a box that is carried stops: in line with an edge or the middle of another one
 * that is near, and on the grid when there is none.
 *
 * @param box - the box, where the pointer has it
 * @param others - the ones that stay
 *
 * @returns its place, and the lines that say why
 */
export const snapped = (
	box: Edges,
	others: readonly Edges[],
): Point & { guides: Guide[] } => {
	const across = (one: Edges) => [
		one.x,
		one.x + one.width / 2,
		one.x + one.width,
	];
	const down = (one: Edges) => [
		one.y,
		one.y + one.height / 2,
		one.y + one.height,
	];
	const x = nearest(across(box), others, across);
	const y = nearest(down(box), others, down);
	const place = {
		x: x ? box.x + x.by : onGrid(box.x),
		y: y ? box.y + y.by : onGrid(box.y),
	};
	const guides: Guide[] = [];

	if (x)
		guides.push({
			at: x.at,
			axis: 'x',
			from: Math.min(place.y, x.box.y),
			to: Math.max(place.y + box.height, x.box.y + x.box.height),
		});
	if (y)
		guides.push({
			at: y.at,
			axis: 'y',
			from: Math.min(place.x, y.box.x),
			to: Math.max(place.x + box.width, y.box.x + y.box.width),
		});

	return { ...place, guides };
};

/** How several boxes are put in order among them. */
export type Arrange = 'across' | 'down' | 'left' | 'top';

/**
 * Where some boxes go when they are put in line, or apart from each other the same.
 *
 * @param boxes - the boxes
 * @param how - in line by their left or their top, or spread across or down
 *
 * @returns the place of each, by its id
 */
export const arranged = (
	boxes: readonly TableBox[],
	how: Arrange,
): Record<string, Point> => {
	const isAcross = how === 'across' || how === 'top';
	const start = isAcross ? 'x' : 'y';
	const size = isAcross ? 'width' : 'height';

	if (how === 'left' || how === 'top') {
		const edge = how === 'left' ? 'x' : 'y';
		const at = Math.min(...boxes.map((box) => box[edge]));

		return Object.fromEntries(
			boxes.map((box) => [
				box.table.id,
				{ x: box.x, y: box.y, [edge]: at },
			]),
		);
	}

	const sorted = boxes.toSorted((a, b) => a[start] - b[start]);
	const [first] = sorted;
	const last = sorted.at(-1);

	if (!first || !last) return {};

	const taken = sorted.reduce((sum, box) => sum + box[size], 0);
	const room = last[start] + last[size] - first[start] - taken;
	// nor one over another: what does not fit goes on past the last
	const gap = Math.max(GRID * 2, room / Math.max(1, sorted.length - 1));
	let at = first[start];

	return Object.fromEntries(
		sorted.map((box) => {
			const place = { x: box.x, y: box.y, [start]: Math.round(at) };

			at += box[size] + gap;

			return [box.table.id, place];
		}),
	);
};

/** The boxes a rectangle touches. */
export const within = (boxes: readonly TableBox[], area: Edges) =>
	boxes
		.filter(
			(box) =>
				box.x < area.x + area.width &&
				area.x < box.x + box.width &&
				box.y < area.y + area.height &&
				area.y < box.y + box.height,
		)
		.map(({ table }) => table.id);

/**
 * A name nobody has: the one given, or with the first number that is free.
 *
 * @param base - the name
 * @param taken - whether one is taken
 *
 * @returns the name
 */
export const freeName = (base: string, taken: (name: string) => boolean) => {
	let name = base;

	for (let next = 2; taken(name); next += 1) name = `${base}_${next}`;

	return name;
};

/** The schema most of the boxes are in: where a new one goes. */
export const usualSchema = ({ tables }: DbSchema) => {
	const counts = new Map<string, number>();

	for (const { kind, name, schema } of tables) {
		if (kind === 'note') continue;

		const own =
			kind === undefined
				? (schema ?? '')
				: name.split('.').slice(0, -1).join('.');

		counts.set(own, (counts.get(own) ?? 0) + 1);
	}

	return [...counts].toSorted(([, a], [, b]) => b - a)[0]?.[0] ?? '';
};

/** The name of a box without its schema, and the schema. */
export const partsOf = ({ kind, name, schema }: DbTable) => {
	if (kind === undefined) return { name, schema: schema ?? '' };
	if (kind === 'note') return { name, schema: '' };

	const dot = name.indexOf('.');

	return {
		name: name.slice(dot + 1),
		schema: dot === -1 ? '' : name.slice(0, dot),
	};
};

/** A layout where a box has another name, as its text has. */
export const renamedIn = (
	layout: DbLayout,
	from: string,
	to: string,
): DbLayout => ({
	folded: layout.folded.map((id) => (id === from ? to : id)),
	tables: Object.fromEntries(
		Object.entries(layout.tables).map(([id, place]) => [
			id === from ? to : id,
			place,
		]),
	),
});

/** The tags of a diagram, in the order they are written. */
export const tagsOf = ({ tables }: DbSchema) => [
	...new Set(tables.flatMap(({ tags }) => tags ?? [])),
];

/** What of the boxes is at a place: a box, and the column of the row. */
export const placeAt = (boxes: readonly TableBox[], { x, y }: Point) => {
	// the last one is drawn over the others
	const box = boxes.findLast(
		(one) =>
			one.x <= x &&
			x <= one.x + one.width &&
			one.y <= y &&
			y <= one.y + one.height,
	);

	if (!box) return;

	const row = Math.floor((y - box.y - HEADER_HEIGHT) / ROW_HEIGHT);
	const column =
		box.isFolded || row < 0 ? undefined : box.table.columns[row]?.name;

	return { column, id: box.table.id, table: box.table };
};

/** The rows that can be put in another order: not the traits, nor what a function gives. */
const isMovable = ({ direction, isField }: DbColumn) =>
	!isField && direction !== 'returns';

/**
 * Where a column goes when it is let go at a height of its box.
 *
 * @param box - the box
 * @param column - the column
 * @param y - the height
 *
 * @returns the column it goes before (none: the last), and where the line is drawn;
 * nothing where it is already
 */
export const columnPlace = (
	{ table: { columns }, y: top }: TableBox,
	column: string,
	y: number,
) => {
	const first = columns.findIndex(isMovable);
	const from = columns.findIndex(({ name }) => name === column);
	const last = columns.findLastIndex(isMovable) + 1;

	if (from < first || first === -1) return;

	const to = Math.min(
		last,
		Math.max(first, Math.round((y - top - HEADER_HEIGHT) / ROW_HEIGHT)),
	);

	if (to === from || to === from + 1) return;

	return {
		at: top + HEADER_HEIGHT + to * ROW_HEIGHT,
		before: to === last ? undefined : columns[to]?.name,
	};
};

/**
 * A relation from a column to another: the key is the one side, whichever way it was
 * drawn.
 */
export const refKind = (from: DbColumn, to: DbColumn): DbRefKind =>
	from.isPrimary && !to.isPrimary ? '1-n' : 'n-1';

/** A free place near another one: under what is there. */
export const freePlace = (
	boxes: readonly TableBox[],
	{ x, y }: Point,
	{ height, width }: { height: number; width: number },
): Point => {
	const place = { x: onGrid(x), y: onGrid(y) };

	for (;;) {
		const under = boxes.filter(
			(box) =>
				box.x < place.x + width &&
				place.x < box.x + box.width &&
				box.y < place.y + height &&
				place.y < box.y + box.height,
		);

		if (under.length === 0) return place;

		place.y =
			onGrid(Math.max(...under.map((box) => box.y + box.height))) +
			GRID * 2;
	}
};

/** Whether what an edit changes is where or how large the boxes are, and not only a look. */
export const isMoving = ({ do: what }: DbmlEdit) =>
	!/^(?:animate|body|color|column\.flag|column\.set|group\.color|ref\.kind|ref\.set)$/u.test(
		what,
	);
