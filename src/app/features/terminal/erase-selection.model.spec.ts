import { describe, expect, test } from 'vitest';
import { eraseKeys, type ErasedSelection } from './erase-selection.model.ts';

const LEFT = '\u001B[D';
const RIGHT = '\u001B[C';
const BACK = '\u007F';

/** A screen of these rows; a row that starts with `+` goes on from the one before. */
const screen = (
	rows: string[],
	rest: Pick<ErasedSelection, 'cursor' | 'end' | 'start'>,
): ErasedSelection => ({
	appCursor: false,
	columns: 10,
	isWrapped: (row) => rows[row]?.startsWith('+') ?? false,
	textOf: (row, from, to) =>
		(rows[row] ?? '').replace(/^\+/u, '').slice(from, to),
	...rest,
});

describe('eraseKeys', () => {
	test('goes back to the end of what is selected and erases it', () => {
		// `> git stats`, the cursor after it, `stat` selected
		const keys = eraseKeys(
			screen(['> git stats'], {
				cursor: { x: 11, y: 0 },
				end: { x: 10, y: 0 },
				start: { x: 6, y: 0 },
			}),
		);

		expect(keys).toBe(LEFT + BACK.repeat(4));
	});

	test('goes forward when the cursor is before it', () => {
		const keys = eraseKeys(
			screen(['> git stats'], {
				cursor: { x: 2, y: 0 },
				end: { x: 5, y: 0 },
				start: { x: 2, y: 0 },
			}),
		);

		expect(keys).toBe(RIGHT.repeat(3) + BACK.repeat(3));
	});

	test('follows a line that is longer than the screen', () => {
		const keys = eraseKeys(
			screen(['> 34567890', '+abcdef'], {
				cursor: { x: 6, y: 1 },
				end: { x: 2, y: 1 },
				start: { x: 8, y: 0 },
			}),
		);

		// `90ab` goes, from four letters before the cursor
		expect(keys).toBe(LEFT.repeat(4) + BACK.repeat(4));
	});

	test('counts a letter of two cells, or of two units, once', () => {
		const keys = eraseKeys(
			screen(['> a😀b'], {
				cursor: { x: 6, y: 0 },
				end: { x: 5, y: 0 },
				start: { x: 2, y: 0 },
			}),
		);

		expect(keys).toBe(LEFT + BACK.repeat(2));
	});

	test('leaves alone what is not in the line being written', () => {
		const rows = ['old output', '> now'];

		expect(
			eraseKeys(
				screen(rows, {
					cursor: { x: 5, y: 1 },
					end: { x: 3, y: 0 },
					start: { x: 0, y: 0 },
				}),
			),
		).toBeUndefined();
		// from the output into the line: not all of it can be erased
		expect(
			eraseKeys(
				screen(rows, {
					cursor: { x: 5, y: 1 },
					end: { x: 4, y: 1 },
					start: { x: 4, y: 0 },
				}),
			),
		).toBeUndefined();
		// nothing selected
		expect(
			eraseKeys(
				screen(rows, {
					cursor: { x: 5, y: 1 },
					end: { x: 2, y: 1 },
					start: { x: 2, y: 1 },
				}),
			),
		).toBeUndefined();
	});

	test('sends the arrows an application asked for', () => {
		const keys = eraseKeys({
			...screen(['> abc'], {
				cursor: { x: 5, y: 0 },
				end: { x: 4, y: 0 },
				start: { x: 3, y: 0 },
			}),
			appCursor: true,
		});

		expect(keys).toBe(`\u001BOD${BACK}`);
	});
});
