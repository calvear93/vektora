import { describe, expect, test } from 'vitest';
import { type DbColumn, type DbEvent } from '../../ipc/ipc.model.ts';
import {
	countCut,
	nextSort,
	placesShown,
	toRead,
	widthsOf,
	written,
} from './cells.model.ts';
import { endRun, newRun, withEvent } from './run.model.ts';

const column = (name: string, kind: DbColumn['kind'] = 'text'): DbColumn => ({
	kind,
	name,
	type: kind,
});

const told = (...events: DbEvent[]) => events.reduce(withEvent, newRun(0));

const STARTED: DbEvent = {
	line: 1,
	risk: 'read',
	statement: 0,
	text: 'select 1',
	type: 'started',
};

describe('a run', () => {
	test('has the rows of each result as they come', () => {
		const run = told(
			STARTED,
			{
				columns: [column('a')],
				result: 0,
				statement: 0,
				type: 'columns',
			},
			{ result: 0, rows: [['1']], statement: 0, type: 'rows' },
			// of MongoDB: a later document has something else
			{
				columns: [column('a'), column('b')],
				result: 0,
				statement: 0,
				type: 'columns',
			},
			{ result: 0, rows: [['2', '3']], statement: 0, type: 'rows' },
			{
				result: 0,
				rows: 2,
				statement: 0,
				truncated: 'rows',
				type: 'resultEnd',
			},
			{ elapsedMs: 5, statement: 0, type: 'done' },
		);

		expect(run.results).toHaveLength(1);
		expect(run.results[0]).toMatchObject({
			isWhole: true,
			rows: [['1'], ['2', '3']],
			truncated: 'rows',
		});
		expect(run.results[0]!.columns).toHaveLength(2);
		expect(run.statements[0]).toMatchObject({
			elapsedMs: 5,
			status: 'done',
		});
	});

	test('that fails says where, once', () => {
		const error = { kind: 'server', message: 'no' } as const;
		const run = endRun(
			told(STARTED, {
				elapsedMs: 1,
				error,
				statement: 0,
				type: 'failed',
			}),
			error,
		);

		expect(run.statements[0]?.error).toBe(error);
		expect(run.error).toBeUndefined();
		// one that never began has no statement to be told with
		expect(endRun(newRun(0), error).error).toBe(error);
	});
});

describe('the rows on show', () => {
	const rows = [
		['10', 'b'],
		['9', null],
		['9007199254740993', 'A'],
		[null, 'c'],
	];
	const columns = [column('n', 'number'), column('t')];

	test('numbers go by their value, and what has none is last', () => {
		expect(
			placesShown(rows, columns, '', { column: 0, isDescending: false }),
		).toStrictEqual([1, 0, 2, 3]);
		expect(
			placesShown(rows, columns, '', { column: 0, isDescending: true }),
		).toStrictEqual([2, 0, 1, 3]);
	});

	test('a search leaves those that have it', () => {
		expect(placesShown(rows, columns, 'a', undefined)).toStrictEqual([2]);
	});

	test('a third press leaves them as they came', () => {
		const second = nextSort(nextSort(undefined, 1), 1);

		expect(second).toStrictEqual({ column: 1, isDescending: true });
		expect(nextSort(second, 1)).toBeUndefined();
	});
});

describe('what is copied', () => {
	const columns = [
		column('id', 'number'),
		column('it"s'),
		column('j', 'json'),
	];
	const rows = [
		[1, 'O\'Hara, "x"', '{"a":1}'],
		['2', null, null],
	];

	test('as CSV, as a sheet and as JSON', () => {
		expect(written('csv', columns, rows)).toBe(
			'id,"it""s",j\n1,"O\'Hara, ""x""","{""a"":1}"\n2,,',
		);
		expect(written('tsv', columns, [['1', 'a\tb\nc', null]])).toBe(
			'id\tit"s\tj\n1\ta b c\t',
		);
		expect(JSON.parse(written('json', columns, rows))).toStrictEqual([
			{ id: 1, 'it"s': 'O\'Hara, "x"', j: { a: 1 } },
			{ id: '2', 'it"s': null, j: null },
		]);
	});

	test('as statements, with nothing that leaves its quotes', () => {
		expect(written('insert', columns.slice(0, 2), rows, '"t"')).toBe(
			`INSERT INTO "t" ("id", "it"s") VALUES (1, 'O''Hara, "x"');\n` +
				`INSERT INTO "t" ("id", "it"s") VALUES (2, NULL);`,
		);
	});

	test('a backslash does not take the quote with it, where it would', () => {
		const text = String.raw`\'); DROP TABLE a; -- `;

		expect(
			written('insert', [column('a')], [[text]], 't', undefined, 'mysql'),
		).toBe(
			String.raw`INSERT INTO t ("a") VALUES ('\\''); DROP TABLE a; -- ');`,
		);
	});

	test('each engine has its own yes, and its own bytes', () => {
		const one = (engine: Parameters<typeof written>[5]) =>
			written(
				'insert',
				[column('ok'), column('raw')],
				[[true, { hex: 'cafe', size: 2 }]],
				't',
				undefined,
				engine,
			).replace(/^.*VALUES /u, '');

		expect(one('sqlserver')).toBe('(1, 0xcafe);');
		expect(one('iris')).toBe("(1, X'cafe');");
		expect(one('postgres')).toBe(String.raw`(TRUE, '\xcafe');`);
		expect(one('mysql')).toBe('(TRUE, 0xcafe);');
		expect(one('sqlite')).toBe("(TRUE, X'cafe');");
	});

	test('what is only a beginning is counted', () => {
		expect(
			countCut([
				['whole', { size: 9, text: 'beg' }, null],
				[{ hex: 'ca', size: 1 }, { hex: 'ca', size: 4 }, undefined],
			]),
		).toBe(2);
	});

	test('what a sheet would take for a formula is only a text', () => {
		const one = (cell: string) =>
			written('csv', [column('a')], [[cell]]).split('\n')[1];

		expect(one('=1+1')).toBe("'=1+1");
		expect(one("+cmd|' /C calc'!A0")).toBe("'+cmd|' /C calc'!A0");
		expect(one('-12.5')).toBe('-12.5');
		expect(one('+56 9 1234 5678')).toBe('+56 9 1234 5678');
	});

	test('one value goes as it is', () => {
		expect(written('tsv', [column('a')], [['x\ny']])).toBe('x\ny');
	});
});

test('a column is as wide as its first rows, within reason', () => {
	expect(widthsOf([column('a')], [['x'.repeat(200)]])).toStrictEqual([42]);
	expect(widthsOf([column('a')], [])).toStrictEqual([6]);
});

test('JSON is read with its lines', () => {
	expect(toRead('{"a":1}')).toStrictEqual({
		isJson: true,
		text: '{\n  "a": 1\n}',
	});
	expect(toRead('{nope')).toStrictEqual({ isJson: false, text: '{nope' });
});
