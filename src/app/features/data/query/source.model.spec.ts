import { describe, expect, test } from 'vitest';
import {
	type DbColumn,
	type DbColumnInfo,
	type DbEngine,
	type DbTableColumns,
} from '../../../ipc/ipc.model.ts';
import { lookAt, readLook, writeLook } from '../look.model.ts';
import { conditionFor, sourceOf, withCondition } from './source.model.ts';

const info = (name: string, more: Partial<DbColumnInfo> = {}) => ({
	name,
	nullable: false,
	primaryKey: false,
	type: 'text',
	...more,
});
const NAMES: DbTableColumns[] = [
	{
		columns: [info('id', { primaryKey: true }), info('name')],
		schema: 'public',
		table: 'customers',
	},
	{
		columns: [
			info('id', { primaryKey: true }),
			info('customer_id', { foreignKey: 'public.customers.id' }),
			info('gone_id', { foreignKey: 'other.gone.id' }),
		],
		schema: 'public',
		table: 'orders',
	},
];
const given = (...names: string[]) =>
	names.map((name): DbColumn => ({ kind: 'text', name, type: 'text' }));
const linked = (statement: string, ...names: string[]) =>
	sourceOf(statement, given(...names), NAMES)?.columns.map(
		(column) => column?.target?.table,
	);

describe('the table that some rows are of', () => {
	// tests
	test('its keys and what they point at are known', () => {
		expect(
			sourceOf(
				'SELECT * FROM "public"."orders" LIMIT 200;',
				given('id', 'customer_id', 'gone_id'),
				NAMES,
				'shop',
			),
		).toEqual({
			columns: [
				{ isKey: true, name: 'id', target: undefined },
				{
					isKey: false,
					name: 'customer_id',
					target: {
						column: 'id',
						path: [
							{ kind: 'database', name: 'shop' },
							{ kind: 'schema', name: 'public' },
							{ kind: 'table', name: 'customers' },
						],
						table: 'customers',
					},
				},
				// its table was not read
				{ isKey: false, name: 'gone_id', target: undefined },
			],
			name: 'orders',
			table: {
				keys: ['id'],
				path: [
					{ kind: 'database', name: 'shop' },
					{ kind: 'schema', name: 'public' },
					{ kind: 'table', name: 'orders' },
				],
			},
		});
	});

	test('the columns that are chosen are known by their place', () => {
		expect(
			linked(
				"select o.customer_id, id from orders o where note = 'from x' order by 1",
				'customer_id',
				'id',
			),
		).toEqual(['customers', undefined]);
		// one with another name, or worked out, is not the one it seems
		expect(
			linked(
				'select id as customer_id, max(customer_id) from orders',
				'customer_id',
				'customer_id',
			),
		).toEqual([undefined, undefined]);
	});

	test.each([
		'select * from orders, customers',
		'select * from orders o join customers c on c.id = o.customer_id',
		'select * from orders where id in (select id from customers)',
		'select * from orders union select * from customers',
		'select * from (select 1) x',
		'select * from rows_of(3)',
		'select customer_id from orders group by customer_id',
		'delete from orders',
	])('with any doubt, nothing is said: %s', (statement) => {
		expect(sourceOf(statement, given('customer_id'), NAMES)).toBe(
			undefined,
		);
	});

	test('a table that is in two schemas is not one of them', () => {
		const both = [...NAMES, { ...NAMES[1]!, schema: 'old' }];

		expect(
			sourceOf('select * from orders', given('id'), both)?.columns,
		).toEqual([]);
		expect(
			sourceOf('select * from old.orders', given('id'), both)?.columns,
		).toHaveLength(1);
		// and one of another database is not here
		expect(
			sourceOf('select * from b.old.orders', given('id'), both, 'a')
				?.columns,
		).toEqual([]);
	});

	test('SQLite says its keys with no schema, or only the table', () => {
		const names = ['customers.id', 'customers.'].map((foreignKey) => [
			{ ...NAMES[0]!, schema: 'main' },
			{
				columns: [info('customer_id', { foreignKey })],
				schema: 'main',
				table: 'orders',
			},
		]);

		for (const one of names)
			expect(
				sourceOf(
					'select * from orders',
					given('customer_id'),
					one,
					'main',
				)?.columns[0]?.target,
			).toMatchObject({
				column: 'id',
				path: [
					{ kind: 'database', name: 'main' },
					{ kind: 'table', name: 'customers' },
				],
			});
	});
});

describe('the condition of a table that is looked at', () => {
	// tests
	test.each<[DbEngine, string]>([
		['postgres', 'SELECT * FROM "a"\nWHERE x = 1\nLIMIT 200;'],
		['mysql', 'SELECT * FROM `a`\nWHERE x = 1\nLIMIT 200;'],
		['sqlite', 'SELECT * FROM "a"\nWHERE x = 1\nLIMIT 200;'],
		['sqlserver', 'SELECT TOP 200 * FROM [a]\nWHERE x = 1;'],
		['iris', 'SELECT TOP 200 * FROM "a"\nWHERE x = 1;'],
		['odbc', 'SELECT * FROM "a"\nWHERE x = 1;'],
	])('%s has it in its place, and it is read back', (engine, text) => {
		const path = [{ kind: 'table', name: 'a' } as const];

		expect(lookAt(engine, path, '', ' x = 1 ')).toBe(text);

		const look = readLook(engine, text)!;

		expect(look.condition).toBe('x = 1');
		expect(writeLook(engine, look)).toBe(text);
		expect(readLook(engine, lookAt(engine, path)!)?.condition).toBe('');
	});

	test('what the person wrote is theirs', () => {
		expect(readLook('postgres', 'select * from a')).toBeUndefined();
		expect(
			readLook('postgres', 'SELECT id FROM "a" LIMIT 200;'),
		).toBeUndefined();
		expect(readLook('mongodb', 'db.a.find({})')).toBeUndefined();
	});

	test('a value is written as its engine takes it', () => {
		expect(conditionFor('postgres', 'a"b', 'text', "O'Neil")).toBe(
			`"a""b" = 'O''Neil'`,
		);
		expect(conditionFor('sqlserver', 'on', 'bool', true)).toBe('[on] = 1');
		expect(conditionFor('mysql', 'n', 'number', 3)).toBe('`n` = 3');
		expect(conditionFor('postgres', 'n', 'text', null)).toBe('"n" IS NULL');
		expect(
			conditionFor('sqlite', 'n', 'binary', { hex: '00ff', size: 2 }),
		).toBe(`"n" = X'00ff'`);
		// the beginning of a value finds nothing, and JSON is not compared
		expect(
			conditionFor('postgres', 'n', 'text', { size: 9000, text: 'a' }),
		).toBeUndefined();
		expect(conditionFor('postgres', 'n', 'json', '{}')).toBeUndefined();
	});

	test('one more goes with the ones there were', () => {
		expect(withCondition('', 'b = 2')).toBe('b = 2');
		expect(withCondition('a = 1 OR a = 3', 'b = 2')).toBe(
			'(a = 1 OR a = 3) AND b = 2',
		);
		expect(withCondition("a = 'order by' ORDER BY a", 'b = 2')).toBe(
			"(a = 'order by') AND b = 2 ORDER BY a",
		);
	});
});
