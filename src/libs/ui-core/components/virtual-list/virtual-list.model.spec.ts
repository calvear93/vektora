import { describe, expect, test } from 'vitest';
import {
	drawsSame,
	rowByKey,
	type RowMetrics,
	rowPieces,
	scrollToSee,
} from './virtual-list.model.ts';

const at = (row: number, more: Partial<RowMetrics> = {}): RowMetrics => ({
	rowHeight: 20,
	scrollTop: row * 20,
	viewport: 200,
	...more,
});

const rowsOf = (pieces: ReturnType<typeof rowPieces>) =>
	pieces.flatMap(({ row }) => (row === undefined ? [] : [row]));

describe(rowPieces, () => {
	test('a short list is drawn whole, whatever its scroll', () => {
		expect(rowsOf(rowPieces(100, at(90), []))).toHaveLength(100);
		expect(rowPieces(0, at(0), [])).toStrictEqual([]);
	});

	test('a long one draws what is in sight, and keeps the room of the rest', () => {
		const pieces = rowPieces(10_000, at(5000), []);

		expect(rowsOf(pieces)).toHaveLength(32);
		expect(rowsOf(pieces)).toContain(5000);
		expect(rowsOf(pieces)).toContain(5009);
		// the room and the rows are as tall as the list
		expect(pieces.reduce((sum, piece) => sum + (piece.gap ?? 20), 0)).toBe(
			200_000,
		);
	});

	test('a pinned row stays, before and after what is in sight', () => {
		expect(rowPieces(1000, at(500), [3, 900, -1, 5000])).toStrictEqual([
			{ from: 0, gap: 60 },
			{ row: 3 },
			{ from: 4, gap: 9680 },
			...Array.from({ length: 32 }, (_, index) => ({ row: 488 + index })),
			{ from: 520, gap: 7600 },
			{ row: 900 },
			{ from: 901, gap: 1980 },
		]);
	});

	test('nothing that stays changes its place from a scroll to another', () => {
		const names = (row: number) =>
			rowPieces(1000, at(row), [300]).map((piece) =>
				piece.gap === undefined ? piece.row : piece.from,
			);

		// each by the row it is, or the first it stands for: always in order
		for (const row of [0, 280, 310, 600, 990])
			expect(names(row)).toStrictEqual(
				names(row).toSorted((one, other) => one - other),
			);
	});

	test('with no size yet, the first rows', () => {
		expect(
			rowsOf(rowPieces(500, at(0, { viewport: 0 }), [])),
		).toStrictEqual(Array.from({ length: 40 }, (_, index) => index));
	});
});

describe(drawsSame, () => {
	test('a scroll of a row draws nothing; one further, or another height, does', () => {
		expect(drawsSame(1000, at(500), at(501))).toBe(true);
		expect(drawsSame(1000, at(500), at(520))).toBe(false);
		expect(drawsSame(1000, at(500), at(500, { rowHeight: 20.5 }))).toBe(
			false,
		);
	});
});

describe(scrollToSee, () => {
	const view = { end: 300, start: 100 };

	test.each([
		{ by: 0, row: { end: 120, start: 100 }, where: 'in sight' },
		{ by: -40, row: { end: 80, start: 60 }, where: 'above' },
		{ by: 25, row: { end: 325, start: 305 }, where: 'below' },
		{ by: 50, row: { end: 500, start: 150 }, where: 'taller than it' },
	])('one $where: $by', ({ by, row }) => {
		expect(scrollToSee(row, view)).toBe(by);
	});
});

describe(rowByKey, () => {
	test.each([
		['ArrowDown', 5, 6],
		['ArrowUp', 5, 4],
		['ArrowUp', 0, 0],
		['ArrowDown', 99, 99],
		['PageDown', 5, 15],
		['PageUp', 5, 0],
		['End', 5, 99],
		['Home', 5, 0],
	])('%s from %i goes to %i', (key, from, to) => {
		expect(rowByKey(key, from, 100, 10)).toBe(to);
	});

	test('any other key does not move, nor in an empty list', () => {
		expect(rowByKey('Enter', 5, 100, 10)).toBeUndefined();
		expect(rowByKey('End', 0, 0, 10)).toBeUndefined();
	});
});
