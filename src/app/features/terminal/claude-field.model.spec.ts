import { describe, expect, test } from 'vitest';
import {
	type FieldCell,
	lineAt,
	marksOf,
	moveStop,
	readField,
	stopAt,
	textBetween,
	wordAt,
} from './claude-field.model.ts';

const COLUMNS = 30;
const RULE = '─'.repeat(COLUMNS);

/** The cells of a row: what is between ‹ and › is dim, and an emoji takes two. */
const cellsOf = (row: string): FieldCell[] => {
	let isDim = false;
	const cells: FieldCell[] = [];

	for (const text of row)
		if (text === '‹' || text === '›') isDim = text === '‹';
		else {
			cells.push({ isDim, text });
			if (/\p{Extended_Pictographic}/u.test(text))
				cells.push({ isDim, text: '' });
		}
	while (cells.length < COLUMNS) cells.push({ isDim: false, text: ' ' });

	return cells;
};

/** The box with some rows, and the cursor where there is a |. */
const fieldOf = (
	written: string[],
	{ around = [], over = RULE }: { around?: string[]; over?: string } = {},
) => {
	const rows = ['● An answer', '', over, ...written, RULE, '  manual mode'];
	const all = [...around, ...rows];
	const y = all.findIndex((row) => row.includes('|'));
	const x = cellsOf(
		all[y].split('|')[0].replaceAll(/[‹›]/gu, ''),
	).findLastIndex(() => true);
	const before = [...all[y].split('|')[0].replaceAll(/[‹›]/gu, '')].reduce(
		(sum, text) => sum + (/\p{Extended_Pictographic}/u.test(text) ? 2 : 1),
		0,
	);

	expect(x).toBeGreaterThan(0);

	return readField({
		columns: COLUMNS,
		cursor: { x: before, y },
		rows: all.map((row) => cellsOf(row.replace('|', ''))),
	});
};

const allOf = (field: NonNullable<ReturnType<typeof readField>>) =>
	textBetween(field, 0, field.stops.length - 1);

describe(readField, () => {
	test('reads what is written and where the cursor is', () => {
		const field = fieldOf(['❯ uno| dos'])!;

		expect(allOf(field)).toBe('uno dos');
		expect(field.cursor).toBe(3);
		expect(field.top).toBe(3);
		expect(field.isCut).toBeFalsy();
	});

	test('one with nothing has one place', () => {
		expect(fieldOf(['❯ |'])!.stops).toHaveLength(1);
	});

	test('a wide letter and an accent are one each', () => {
		const field = fieldOf(['❯ ñá 😀 x|'])!;

		expect(allOf(field)).toBe('ñá 😀 x');
		expect(field.stops.map(({ x }) => x)).toStrictEqual([
			2, 3, 4, 5, 7, 8, 9,
		]);
	});

	test('tells a line that was cut from one that ended', () => {
		// 26 letters fit: the word that follows did not
		const cut = fieldOf(['❯ aaaa bbbb cccc dddd eeee', '  ffff|'])!;
		const ended = fieldOf(['❯ aaaa bbbb', '  ffff|'])!;
		const empty = fieldOf(['❯ aaaa', '', '  ffff|'])!;

		expect(allOf(cut)).toBe('aaaa bbbb cccc dddd eeee ffff');
		expect(allOf(ended)).toBe('aaaa bbbb\nffff');
		expect(allOf(empty)).toBe('aaaa\n\nffff');
	});

	test('a word longer than the box has nothing between its rows', () => {
		const field = fieldOf([`❯ ${'x'.repeat(26)}`, '  yy|'])!;

		expect(allOf(field)).toBe(`${'x'.repeat(26)}yy`);
	});

	test('what was pasted goes as one', () => {
		const field = fieldOf(['❯ a [Image #1] b|'])!;

		expect(field.stops.map(({ text }) => text)).toStrictEqual([
			'a',
			' ',
			'[Image #1]',
			' ',
			'b',
			'',
		]);
	});

	test('what Claude suggests is not written', () => {
		expect(allOf(fieldOf(['❯ /model| ‹[model]›'])!)).toBe('/model');
		expect(allOf(fieldOf(['❯ |T‹ry this›'])!)).toBe('');
	});

	test('the box of a named conversation is a box', () => {
		const over = `─── mine ${'─'.repeat(COLUMNS - 9)}`;

		expect(allOf(fieldOf(['❯ hi|'], { over })!)).toBe('hi');
	});

	test('one drawn a row over its place is not read', () => {
		const rows = [
			'  what I wrote',
			`${'─'.repeat(COLUMNS - 7)} mine ─`,
			'❯ ⏸ plan mode on',
			RULE,
			'',
		].map(cellsOf);

		expect(
			readField({ columns: COLUMNS, cursor: { x: 2, y: 2 }, rows }),
		).toBeUndefined();
	});

	test('one that goes on over the screen is known to be cut', () => {
		const field = fieldOf(['  two', '  three|'])!;

		expect(field.isCut).toBeTruthy();
		expect(allOf(field)).toBe('two\nthree');
	});

	test('what only looks like it is not', () => {
		// a message that was sent, with the cursor in it
		expect(
			fieldOf(['❯ now'], { around: ['', '❯ sent|', ''] }),
		).toBeUndefined();
		// a table of an answer
		expect(
			fieldOf(['❯ now'], { around: [RULE, 'name| value', RULE] }),
		).toBeUndefined();
	});
});

describe(stopAt, () => {
	test('past the end of a row it is its end, and before its start, its start', () => {
		const { stops } = fieldOf(['❯ uno', '  dos|'])!;

		expect(stopAt(stops, { row: 0, x: 90 })).toBe(3);
		expect(stopAt(stops, { row: 1, x: 0 })).toBe(4);
	});
});

describe(wordAt, () => {
	test('takes the word, or the signs, under it', () => {
		const field = fieldOf(['❯ uno, dos|'])!;

		expect(wordAt(field, 1)).toStrictEqual([0, 3]);
		expect(wordAt(field, 3)).toStrictEqual([3, 4]);
		expect(wordAt(field, field.stops.length - 1)).toStrictEqual([5, 8]);
	});
});

describe(lineAt, () => {
	test('takes a line however many rows it has', () => {
		const field = fieldOf([
			'❯ aaaa bbbb cccc dddd eeee',
			'  ffff',
			'  end|',
		])!;

		expect(textBetween(field, ...lineAt(field, 2))).toBe(
			'aaaa bbbb cccc dddd eeee ffff',
		);
	});
});

describe(moveStop, () => {
	test('goes by letters, words, rows and to its ends', () => {
		const field = fieldOf(['❯ uno dos', '  tres|'])!;
		const { cursor } = field;

		expect(moveStop(field, cursor, 'wordLeft')).toBe(8);
		expect(moveStop(field, 8, 'wordLeft')).toBe(4);
		expect(moveStop(field, 0, 'wordRight')).toBe(4);
		expect(moveStop(field, cursor, 'up')).toBe(4);
		expect(moveStop(field, 0, 'up')).toBe(0);
		expect(moveStop(field, 0, 'down')).toBe(8);
		expect(moveStop(field, 9, 'start')).toBe(8);
		expect(moveStop(field, 0, 'end')).toBe(7);
		expect(moveStop(field, cursor, 'right')).toBe(cursor);
		expect(moveStop(field, 5, 'first')).toBe(0);
		expect(moveStop(field, 0, 'last')).toBe(cursor);
	});
});

describe(marksOf, () => {
	test('marks each row, and the break after it', () => {
		const field = fieldOf(['❯ uno', '', '  dos|'])!;

		expect(marksOf(field, 1, field.stops.length - 1)).toStrictEqual([
			{ from: 3, row: 0, to: 6 },
			{ from: 2, row: 1, to: 3 },
			{ from: 2, row: 2, to: 5 },
		]);
	});
});
