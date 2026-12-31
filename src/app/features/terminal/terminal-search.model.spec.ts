import { describe, expect, test } from 'vitest';
import { findInRows, type TerminalRows } from './terminal-search.model.ts';

/** Rows as a terminal keeps them; one that starts with `+` goes on from the one before. */
const rowsOf = (...lines: string[]): TerminalRows => ({
	getLine: (row) =>
		lines[row] === undefined
			? undefined
			: {
					isWrapped: lines[row].startsWith('+'),
					translateToString: () => lines[row].replace(/^\+/u, ''),
				},
	length: lines.length,
});

describe('a text in a terminal', () => {
	test('gives the last lines first, and no more than asked', () => {
		const rows = rowsOf('error one', 'fine', 'error two', 'error three');

		expect(
			findInRows(rows, 80, 'error', 2).map(({ row, text }) => [
				row,
				text,
			]),
		).toStrictEqual([
			[3, 'error three'],
			[2, 'error two'],
		]);
	});

	test('case and accents do not count', () => {
		expect(
			findInRows(rowsOf('La Sesión terminó'), 80, 'SESION', 5),
		).toStrictEqual([
			{ column: 3, length: 6, row: 0, text: 'La Sesión terminó' },
		]);
	});

	test('a line that wraps is one line, and its place is a row and a column', () => {
		const rows = rowsOf('0123456789', '+01needle89', 'after');

		expect(findInRows(rows, 10, 'needle', 5)).toStrictEqual([
			{ column: 2, length: 6, row: 1, text: '012345678901needle89' },
		]);
		// split by the edge of the terminal, it is found too
		expect(
			findInRows(rowsOf('01234nee', '+dle'), 8, 'needle', 5),
		).toMatchObject([{ column: 5, row: 0 }]);
	});

	test('a long line is cut around the text', () => {
		const [match] = findInRows(
			rowsOf(`${'x'.repeat(300)}needle${'y'.repeat(300)}`),
			1000,
			'needle',
			1,
		);

		expect(match.text).toHaveLength(160);
		expect(match.text).toContain('needle');
	});

	test('nothing is found for nothing', () => {
		expect(findInRows(rowsOf('a', 'b'), 80, '  ', 5)).toStrictEqual([]);
	});
});
