import { describe, expect, test } from 'vitest';
import {
	type DbColumn,
	HEADER_HEIGHT,
	ROW_HEIGHT,
	type TableBox,
} from '../dbml.model.ts';
import {
	arranged,
	columnPlace,
	freeName,
	freePlace,
	isMoving,
	partsOf,
	placeAt,
	refKind,
	snapped,
	within,
} from './design.model.ts';

const box = (id: string, x: number, y: number, width = 100, height = 50) =>
	({
		height,
		table: { columns: [], id, name: id },
		width,
		x,
		y,
	}) satisfies TableBox;

describe(snapped, () => {
	test('goes to the grid with nothing near', () => {
		expect(snapped(box('a', 303, 408), [box('b', 0, 0)])).toStrictEqual({
			guides: [],
			x: 300,
			y: 410,
		});
	});

	test('is in line with the edge of one that is near, and says so', () => {
		expect(snapped(box('a', 4, 208), [box('b', 0, 0)])).toStrictEqual({
			guides: [{ at: 0, axis: 'x', from: 0, to: 260 }],
			x: 0,
			y: 210,
		});
	});
});

test('boxes are put in line, and spread with the same room', () => {
	const boxes = [box('a', 0, 5), box('b', 120, 0), box('c', 400, 9)];

	expect(arranged(boxes, 'top')).toStrictEqual({
		a: { x: 0, y: 0 },
		b: { x: 120, y: 0 },
		c: { x: 400, y: 0 },
	});
	expect(arranged(boxes, 'across').b).toStrictEqual({ x: 200, y: 0 });
	// the ones that are over each other are parted
	expect(
		arranged([box('a', 0, 0), box('b', 10, 0)], 'across').b,
	).toStrictEqual({ x: 120, y: 0 });
});

test('a rectangle takes what it touches', () => {
	expect(
		within([box('a', 0, 0), box('b', 200, 0)], {
			height: 10,
			width: 60,
			x: 50,
			y: 20,
		}),
	).toStrictEqual(['a']);
});

test('a name that is taken gets a number', () => {
	expect(freeName('a', (name) => ['a', 'a_2'].includes(name))).toBe('a_3');
	expect(freeName('b', () => false)).toBe('b');
});

test('the schema of a box is apart from its name', () => {
	expect(
		partsOf({ columns: [], id: 'view:s.v', kind: 'view', name: 's.v' }),
	).toStrictEqual({ name: 'v', schema: 's' });
	expect(partsOf({ columns: [], id: 'a', name: 'a' })).toStrictEqual({
		name: 'a',
		schema: '',
	});
});

describe('the rows of a box', () => {
	const column = (name: string, more: Partial<DbColumn> = {}): DbColumn => ({
		isNotNull: false,
		isPrimary: false,
		isUnique: false,
		name,
		type: 'int',
		...more,
	});
	const table: TableBox = {
		...box('t', 0, 100, 200, HEADER_HEIGHT + ROW_HEIGHT * 4),
		table: {
			columns: [
				column('a'),
				column('b'),
				column('c'),
				column('returns', { direction: 'returns' }),
			],
			id: 't',
			name: 't',
		},
	};
	const middle = (row: number) =>
		100 + HEADER_HEIGHT + ROW_HEIGHT * (row + 0.5);

	test('what is under the pointer: the one that is over, and its row', () => {
		const over = box('over', 150, 100);

		expect(placeAt([table], { x: 10, y: middle(1) })).toMatchObject({
			column: 'b',
			id: 't',
		});
		expect(placeAt([table], { x: 10, y: 105 })?.column).toBeUndefined();
		expect(placeAt([table, over], { x: 160, y: 110 })?.id).toBe('over');
		expect(placeAt([table], { x: 500, y: 0 })).toBeUndefined();
	});

	test('a column goes before another, and never after what a function gives', () => {
		const top = 100 + HEADER_HEIGHT;

		expect(columnPlace(table, 'c', top + 2)).toStrictEqual({
			at: top,
			before: 'a',
		});
		expect(columnPlace(table, 'a', top + 1000)).toStrictEqual({
			at: top + ROW_HEIGHT * 3,
			before: undefined,
		});
		// where it is already
		expect(columnPlace(table, 'b', middle(1))).toBeUndefined();
	});

	test('the key is the one side, whichever way it is drawn', () => {
		const key = column('id', { isPrimary: true });

		expect(refKind(key, column('a'))).toBe('1-n');
		expect(refKind(column('a'), key)).toBe('n-1');
		expect(refKind(key, key)).toBe('n-1');
	});
});

test('a new box goes under what is in its place', () => {
	const boxes = [box('a', 0, 0), box('b', 0, 60)];

	expect(
		freePlace(boxes, { x: 300, y: 3 }, { height: 50, width: 90 }),
	).toStrictEqual({ x: 300, y: 0 });
	expect(
		freePlace(boxes, { x: 13, y: 3 }, { height: 50, width: 90 }),
	).toStrictEqual({ x: 10, y: 130 });
});

test('a colour moves nothing, and a new column does', () => {
	expect(isMoving({ color: '#ff0000', do: 'color', ids: ['a'] })).toBe(false);
	expect(isMoving({ do: 'column.add', table: 'a' } as never)).toBe(true);
});
