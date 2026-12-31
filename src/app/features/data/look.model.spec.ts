import { describe, expect, test } from 'vitest';
import { type DbEngine } from '../../ipc/ipc.model.ts';
import { tableName } from './engines.ts';
import {
	hasPages,
	type Look,
	pathOfTable,
	readLook,
	writeLook,
	writeWhole,
} from './look.model.ts';

const SQL: DbEngine[] = [
	'iris',
	'mysql',
	'odbc',
	'postgres',
	'sqlite',
	'sqlserver',
];
const look = (more: Partial<Look> = {}): Look => ({
	condition: '',
	offset: 0,
	order: [],
	rows: 200,
	table: 't',
	...more,
});

describe('a page of a table', () => {
	test('is asked for in the words of each engine', () => {
		const second = look({
			condition: 'a > 1',
			offset: 200,
			order: [{ column: 'id', isDescending: true }],
		});

		expect(writeLook('postgres', second)).toBe(
			'SELECT * FROM t\nWHERE a > 1\nORDER BY "id" DESC\nLIMIT 200 OFFSET 200;',
		);
		expect(writeLook('sqlserver', second)).toBe(
			'SELECT * FROM t\nWHERE a > 1\nORDER BY [id] DESC\nOFFSET 200 ROWS FETCH NEXT 200 ROWS ONLY;',
		);
		expect(writeLook('iris', second)).toBe(
			'SELECT * FROM (SELECT TOP ALL * FROM t\nWHERE a > 1\nORDER BY "id" DESC\n) WHERE %VID BETWEEN 201 AND 400;',
		);
		// it does not skip rows with no order
		expect(writeLook('sqlserver', look({ offset: 200 }))).toContain(
			'ORDER BY (SELECT NULL)',
		);
		expect(hasPages('odbc')).toBe(false);
		expect(hasPages('mongodb')).toBe(false);
	});

	test('is read back whole, in every engine', () => {
		const conditions = [
			'',
			"name = 'a; b'",
			'a = 1\nAND b = 2 -- a note',
			"x = '\nORDER BY y'",
		];
		const orders = [
			[],
			[{ column: 'id', isDescending: false }],
			[
				{ column: 'a", "b DESC', isDescending: true },
				{ column: 'c]]`d', isDescending: false },
			],
		];

		for (const engine of SQL)
			for (const condition of conditions)
				for (const order of orders)
					for (const offset of hasPages(engine) ? [0, 400] : [0]) {
						const asked = look({
							condition,
							offset,
							order,
							rows: engine === 'odbc' ? 200 : 100,
						});

						expect(
							readLook(engine, writeLook(engine, asked)),
						).toStrictEqual(asked);
					}
	});

	test('one the person made their own is not one of these', () => {
		for (const text of [
			'SELECT * FROM t',
			'SELECT id FROM t LIMIT 200;',
			'SELECT * FROM t LIMIT 200; DROP TABLE t;',
			'SELECT * FROM t ORDER BY id LIMIT 200;',
			'SELECT * FROM t\nORDER BY lower("id")\nLIMIT 200;',
		])
			expect(readLook('postgres', text)).toBeUndefined();
	});
});

describe('all of a table that is looked at', () => {
	test.each(SQL)('the name of one in %s leads to it again', (engine) => {
		const path = [
			...(engine === 'mysql'
				? [{ kind: 'database', name: 'a.b' } as const]
				: [{ kind: 'schema', name: 'a.b' } as const]),
			{ kind: 'table', name: 'it"s ]`one' } as const,
		];

		expect(pathOfTable(engine, tableName(engine, path))).toEqual(path);
	});

	test('is in the database of its name, or of its editor', () => {
		expect(pathOfTable('sqlserver', '[d].[s].[t]', 'other')?.[0]).toEqual({
			kind: 'database',
			name: 'd',
		});
		expect(pathOfTable('postgres', '"s"."t"', 'other')?.[0]).toEqual({
			kind: 'database',
			name: 'other',
		});
		expect(pathOfTable('postgres', 'public.t')).toBeUndefined();
		expect(pathOfTable('postgres', '"s"."t')).toBeUndefined();
		expect(pathOfTable('postgres', '"s" "t"')).toBeUndefined();
	});

	test('is asked for with its condition and its order, and with no page', () => {
		expect(
			writeWhole(
				'postgres',
				look({
					condition: 'a > 1',
					offset: 200,
					order: [{ column: 'id', isDescending: true }],
				}),
			),
		).toBe('SELECT * FROM t\nWHERE a > 1\nORDER BY "id" DESC');
	});
});
