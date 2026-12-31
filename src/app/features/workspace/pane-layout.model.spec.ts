import { describe, expect, test } from 'vitest';
import {
	insertLeaf,
	leaves,
	mapLeaves,
	moveLeaf,
	type PaneLayout,
	readLayout,
	removeLeaf,
	rowOf,
	sendLeaf,
	zoneAt,
	zoneBox,
} from './pane-layout.model.ts';

const BOX = { height: 100, left: 0, top: 0, width: 200 };

describe('rowOf', () => {
	test('puts panes side by side, in their order', () => {
		expect(rowOf(['a'])).toBe('a');
		expect(leaves(rowOf(['a', 'b', 'c'])!)).toStrictEqual(['a', 'b', 'c']);
		expect(rowOf([])).toBeUndefined();
	});
});

describe('insertLeaf', () => {
	test('gives a pane half of the space of another, at an edge', () => {
		expect(insertLeaf<string>('a', 'a', 'b', 'right')).toStrictEqual({
			direction: 'row',
			first: 'a',
			second: 'b',
		});
		expect(insertLeaf<string>('a', 'a', 'b', 'top')).toStrictEqual({
			direction: 'column',
			first: 'b',
			second: 'a',
		});
	});

	test('splits only the pane it is told, deep in the layout', () => {
		const layout: PaneLayout = {
			direction: 'row',
			first: 'a',
			second: 'b',
		};

		expect(insertLeaf(layout, 'b', 'c', 'bottom')).toStrictEqual({
			direction: 'row',
			first: 'a',
			second: { direction: 'column', first: 'b', second: 'c' },
		});
	});
});

describe('removeLeaf', () => {
	test('gives the space of a pane to what it shared it with', () => {
		const layout: PaneLayout = {
			direction: 'row',
			first: 'a',
			second: { direction: 'column', first: 'b', second: 'c' },
		};

		expect(removeLeaf(layout, 'b')).toStrictEqual({
			direction: 'row',
			first: 'a',
			second: 'c',
		});
		expect(removeLeaf<string>('a', 'a')).toBeUndefined();
	});
});

describe('moveLeaf', () => {
	const layout: PaneLayout = { direction: 'row', first: 'a', second: 'b' };

	test('moves a pane to an edge of another', () => {
		expect(moveLeaf(layout, 'a', 'b', 'bottom')).toStrictEqual({
			direction: 'column',
			first: 'b',
			second: 'a',
		});
	});

	test('swaps two panes when one is dropped in the middle of the other', () => {
		expect(leaves(moveLeaf(layout, 'a', 'b', 'center'))).toStrictEqual([
			'b',
			'a',
		]);
	});

	test('leaves the layout alone for a pane dropped on itself, or not in it', () => {
		expect(moveLeaf(layout, 'a', 'a', 'left')).toBe(layout);
		expect(moveLeaf(layout, 'x', 'a', 'left')).toBe(layout);
	});
});

describe('sendLeaf', () => {
	test('gives a pane the half of the tab at an edge', () => {
		const layout: PaneLayout = {
			direction: 'row',
			first: 'a',
			second: { direction: 'row', first: 'b', second: 'c' },
		};

		expect(sendLeaf(layout, 'b', 'top')).toStrictEqual({
			direction: 'column',
			first: 'b',
			second: { direction: 'row', first: 'a', second: 'c' },
		});
		// alone, or not in it, there is nowhere to send it
		expect(sendLeaf<string>('a', 'a', 'left')).toBe('a');
		expect(sendLeaf(layout, 'x', 'left')).toBe(layout);
	});
});

describe('readLayout', () => {
	test('reads a layout of the places of its panes', () => {
		const kept = {
			direction: 'column',
			first: 1,
			second: { direction: 'row', first: 0, second: 2 },
		};

		expect(readLayout(kept, 3)).toStrictEqual(kept);
		expect(readLayout(0, 1)).toBe(0);
	});

	test('takes nothing that is not a layout of exactly those panes', () => {
		expect(
			readLayout({ direction: 'row', first: 0, second: 0 }, 2),
		).toBeUndefined();
		expect(
			readLayout({ direction: 'row', first: 0, second: 5 }, 2),
		).toBeUndefined();
		expect(
			readLayout({ direction: 'diagonal', first: 0, second: 1 }, 2),
		).toBeUndefined();
		expect(readLayout(0, 2)).toBeUndefined();
		expect(readLayout('a', 1)).toBeUndefined();
	});
});

describe('mapLeaves', () => {
	test('turns ids into places', () => {
		const ids = ['a', 'b'];

		expect(
			mapLeaves<string, number>(
				{ direction: 'row', first: 'b', second: 'a' },
				(id) => ids.indexOf(id),
			),
		).toStrictEqual({ direction: 'row', first: 1, second: 0 });
	});
});

describe('zoneAt', () => {
	test('is the edge the pointer is near, or the middle', () => {
		expect(zoneAt(BOX, 100, 50)).toBe('center');
		expect(zoneAt(BOX, 10, 50)).toBe('left');
		expect(zoneAt(BOX, 195, 50)).toBe('right');
		expect(zoneAt(BOX, 100, 5)).toBe('top');
		expect(zoneAt(BOX, 100, 96)).toBe('bottom');
	});

	test('a hand that trembles at a limit does not change it', () => {
		// the limit is at 56 of 200
		expect(zoneAt(BOX, 60, 50, 'left')).toBe('left');
		expect(zoneAt(BOX, 60, 50)).toBe('center');
		expect(zoneAt(BOX, 52, 50, 'center')).toBe('center');
		expect(zoneAt(BOX, 52, 50)).toBe('left');
		// well past it, it does
		expect(zoneAt(BOX, 75, 50, 'left')).toBe('center');
		expect(zoneAt(BOX, 30, 50, 'center')).toBe('left');
	});
});

describe('zoneBox', () => {
	test('is the half of the pane at that edge', () => {
		expect(zoneBox(BOX, 'right')).toStrictEqual({
			height: 100,
			left: 100,
			top: 0,
			width: 100,
		});
		expect(zoneBox(BOX, 'bottom')).toStrictEqual({
			height: 50,
			left: 0,
			top: 50,
			width: 200,
		});
		expect(zoneBox(BOX, 'center')).toStrictEqual(BOX);
	});
});
