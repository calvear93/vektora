import { describe, expect, test } from 'vitest';
import { blockOf, copyRows, pasteBlock, readBlock } from './csv.copy.ts';
import { applyChanges, setValues } from './csv.edit.ts';
import { createCsvHistory } from './csv.history.ts';
import { columnKeys, readLooks, USUAL_LOOK } from './csv-look.store.ts';
import { readSource } from './csv.source.ts';

const ROWS = {
	rows: [
		['a|b', '1'],
		['x\ny', ''],
	],
	titles: ['k', 'k'],
};

describe(copyRows, () => {
	test('writes them in each form', () => {
		expect(copyRows(ROWS, 'csv', ';')).toBe('k;k\na|b;1\n"x\ny";');
		expect(copyRows(ROWS, 'markdown', ';')).toBe(
			'| k | k |\n| --- | --- |\n| a\\|b | 1 |\n| x<br>y |  |',
		);
		expect(JSON.parse(copyRows(ROWS, 'json', ';'))).toStrictEqual([
			{ k: 'a|b', 'k 2': '1' },
			{ k: 'x\ny', 'k 2': '' },
		]);
	});
});

describe(readBlock, () => {
	test('reads what a spreadsheet copies, an empty cell alone too', () => {
		expect(readBlock('a\t"b\r\nc"\r\n\r\nd\r\n')).toStrictEqual([
			['a', 'b\r\nc'],
			[''],
			['d'],
		]);
		expect(readBlock(blockOf(ROWS.rows))).toStrictEqual(ROWS.rows);
	});
});

describe(pasteBlock, () => {
	const text = 'a,b,c\n1,2,3\n4,5,6';
	const paste = (
		block: string[][],
		place: Partial<Parameters<typeof pasteBlock>[2]>,
	) => {
		const { changes, ...rest } = pasteBlock(readSource(text), block, {
			columns: [1, 2],
			lines: [1, 2],
			size: { columns: 1, rows: 1 },
			width: 3,
			...place,
		});

		return { ...rest, text: applyChanges(text, changes) };
	};

	test('goes from the first cell on, and adds the rows it needs', () => {
		expect(
			paste(
				[
					['x', 'y', 'z'],
					['v', 'w', 'u'],
				],
				{ lines: [2] },
			),
		).toStrictEqual({
			columns: 2,
			left: 1,
			rows: 2,
			text: 'a,b,c\n1,2,3\n4,x,y\n,v,w',
		});
	});

	test('one value fills what is selected', () => {
		expect(paste([['0']], { size: { columns: 2, rows: 2 } }).text).toBe(
			'a,b,c\n1,0,0\n4,0,0',
		);
	});
});

describe(createCsvHistory, () => {
	const set = (text: string, value: string) =>
		setValues(readSource(text), [{ column: 0, line: 1, value }]);

	test('goes back and forth, step by step', () => {
		const history = createCsvHistory();
		const texts = ['a\n1'];

		for (const value of ['two', '3'])
			texts.push(
				history.push(texts.at(-1)!, {
					changes: set(texts.at(-1)!, value),
					hasSameRows: true,
				}),
			);

		expect(texts).toStrictEqual(['a\n1', 'a\ntwo', 'a\n3']);
		expect(history.undo(texts[2])?.text).toBe(texts[1]);
		expect(history.undo(texts[1])?.text).toBe(texts[0]);
		expect(history.undo(texts[0])).toBeUndefined();
		expect(history.redo(texts[0])?.text).toBe(texts[1]);
		expect(history.redo(texts[1])?.text).toBe(texts[2]);
	});

	test('a text that something else changed has nothing to go back to', () => {
		const history = createCsvHistory();

		history.push('a\n1', { changes: set('a\n1', '2'), hasSameRows: true });

		expect(history.undo('a\n2\n3')).toBeUndefined();
	});

	test('how the file was read comes back too', () => {
		const history = createCsvHistory();
		const other = { ...USUAL_LOOK, separator: ';' };
		const next = history.push('a\n1', {
			changes: set('a\n1', '2'),
			hasSameRows: false,
			looks: [USUAL_LOOK, other],
		});

		expect(history.undo(next)?.look).toBe(USUAL_LOOK);
		expect(history.redo('a\n1')?.look).toBe(other);
	});
});

describe(readLooks, () => {
	test('trusts nothing of what was kept', () => {
		expect(readLooks('x')).toStrictEqual([]);
		expect(
			readLooks([
				['a.csv', { columns: { n: { kind: 'odd' } }, separator: ';;' }],
				[1, {}],
				['b.csv', { hasTitles: false, separator: '|' }],
			]),
		).toMatchObject([
			['a.csv', { columns: { n: {} }, hasTitles: true }],
			['b.csv', { columns: {}, hasTitles: false, separator: '|' }],
		]);
	});
});

describe(columnKeys, () => {
	test('a column with no title of its own is told by its place', () => {
		expect(columnKeys(['a', '', 'b', 'a'])).toStrictEqual([
			'#1',
			'#2',
			'b',
			'#4',
		]);
	});
});
