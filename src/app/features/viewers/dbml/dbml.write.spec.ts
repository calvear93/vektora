import { describe, expect, test } from 'vitest';
import { parseDbml, problemsOf } from './dbml.parse.ts';
import { drawDatabase, toDbml } from './dbml.write.ts';

const TABLES = [
	{
		schema: 'public',
		table: 'users',
		columns: [
			{ name: 'id', nullable: false, primaryKey: true, type: 'integer' },
			{
				default: "'anon'::text",
				name: 'name',
				nullable: false,
				primaryKey: false,
				type: 'text',
			},
			{
				default: 'now()',
				name: 'made at',
				nullable: true,
				primaryKey: false,
				type: 'timestamp with time zone',
			},
		],
	},
	{
		schema: 'sales',
		table: 'orders',
		columns: [
			{ name: 'id', nullable: false, primaryKey: true, type: 'integer' },
			{
				default: '0',
				foreignKey: 'public.users.id',
				name: 'user_id',
				nullable: true,
				primaryKey: false,
				type: 'numeric(10,2)',
			},
			{
				foreignKey: 'other.gone.id',
				name: 'gone_id',
				nullable: true,
				primaryKey: false,
				type: 'integer',
			},
		],
	},
];

describe('toDbml', () => {
	test('writes each table and what points at another', () => {
		expect(toDbml(TABLES)).toBe(
			[
				'Table users {',
				'  id integer [pk]',
				"  name text [not null, default: 'anon']",
				'  "made at" "timestamp with time zone" [default: `now()`]',
				'}',
				'',
				'Table sales.orders {',
				'  id integer [pk]',
				'  user_id numeric(10,2) [default: 0]',
				'  gone_id integer',
				'}',
				'',
				'Ref: sales.orders.user_id > users.id',
				'',
			].join('\n'),
		);
	});

	test('what it writes is read back as the same tables', () => {
		const schema = parseDbml(toDbml(TABLES));

		expect(schema.tables.map(({ id }) => id)).toStrictEqual([
			'users',
			'sales.orders',
		]);
		expect(schema.refs).toHaveLength(1);
		expect(schema.tables[0]?.columns[2]).toMatchObject({
			default: '`now()`',
			name: 'made at',
			type: 'timestamp with time zone',
		});
	});
});

describe('drawDatabase', () => {
	const column = (name: string, type = 'int', primaryKey = false) => ({
		name,
		nullable: true,
		primaryKey,
		type,
	});
	const tables = [
		{
			columns: [column('id', 'int', true), column('yr', 'int', true)],
			schema: 'dbo',
			table: 'orders',
		},
		{
			schema: 'dbo',
			table: 'lines',
			columns: [
				{ ...column('order id'), foreignKey: 'dbo.orders.id' },
				{ ...column('order_yr'), foreignKey: 'dbo.orders.yr' },
			],
		},
		{ columns: [column('id')], schema: 'dbo', table: 'all_of_them' },
	];
	const routine = {
		kind: 'function',
		name: 'f',
		parameters: [{ direction: 'in', name: 'a', type: 'int' }],
		schema: 'dbo',
	};
	const drawn = drawDatabase(tables, {
		enums: [{ name: 'state', schema: 'dbo', values: ['on hold', 'done'] }],
		indexes: [
			{
				// the key begins with the other one
				columns: [{ text: 'yr' }, { text: 'id' }],
				isPrimary: true,
				isUnique: true,
				schema: 'dbo',
				table: 'orders',
			},
			{
				columns: [{ isExpression: true, text: 'lower(x)' }],
				isPrimary: false,
				isUnique: false,
				name: "it's",
				schema: 'dbo',
				table: 'lines',
			},
			{
				columns: [{ text: 'a column nobody told of' }],
				isPrimary: false,
				isUnique: false,
				schema: 'dbo',
				table: 'lines',
			},
		],
		keys: [
			{
				columns: ['order_yr', 'order id'],
				onDelete: 'cascade',
				schema: 'dbo',
				table: 'lines',
				toColumns: [],
				toSchema: 'dbo',
				toTable: 'orders',
			},
		],
		routines: [
			{
				body: 'create view [dbo].[all_of_them] as\nselect 1 as id',
				kind: 'view',
				name: 'all_of_them',
				parameters: [],
				schema: 'dbo',
			},
			routine,
			{ ...routine, body: 'return 1', returns: 'decimal(12,2)' },
		],
	});

	test('it is right, and needs what only a .vdbml has', () => {
		expect(drawn.extension).toBe('vdbml');
		expect(problemsOf(drawn.text, true)).toStrictEqual([]);
	});

	test('a key of several columns is one, in its order', () => {
		expect(drawn.text).toContain('(yr, id) [pk]');
		expect(drawn.text).toContain(
			'Ref: lines.(order_yr, "order id") > orders.(yr, id) [delete: cascade]',
		);
		expect(drawn.text.match(/^Ref/gmu)).toHaveLength(1);
	});

	test('a view is a box of its own, with what it asks for', () => {
		const schema = parseDbml(drawn.text, true);

		expect(
			schema.tables.find(({ id }) => id === 'view:all_of_them'),
		).toMatchObject({ body: 'select 1 as id', columns: [{ name: 'id' }] });
		expect(schema.tables.some(({ id }) => id === 'all_of_them')).toBe(
			false,
		);
	});

	test('two routines with a name are told apart', () => {
		expect(
			parseDbml(drawn.text, true)
				.tables.map(({ id }) => id)
				.filter((id) => id.startsWith('function')),
		).toStrictEqual(['function:f', 'function:f_2']);
	});
});
