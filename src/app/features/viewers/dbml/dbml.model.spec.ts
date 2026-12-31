import { describe, expect, test } from 'vitest';
import {
	around,
	type DbSchema,
	findInSchema,
	flagsOf,
	HEADER_HEIGHT,
	layoutDiagram,
	readDatabase,
	readLayout,
	readParseError,
	ROW_HEIGHT,
	type TableBox,
	touches,
	writeLayout,
} from './dbml.model.ts';
import { parseDbml } from './dbml.parse.ts';

// the shape `database.export()` has in @dbml/core 13, written by hand
const exported = {
	notes: [],
	records: [],
	schemas: [
		{
			name: 'public',
			refs: [
				{
					name: null,
					endpoints: [
						{
							fieldNames: ['id'],
							relation: '1',
							schemaName: null,
							tableName: 'users',
						},
						{
							fieldNames: ['user_id'],
							relation: '*',
							schemaName: 'sales',
							tableName: 'orders',
						},
					],
				},
			],
			tables: [
				{
					alias: null,
					indexes: [],
					name: 'users',
					note: 'people',
					fields: [
						{
							name: 'id',
							note: null,
							pk: true,
							unique: false,
							type: {
								args: null,
								schemaName: null,
								type_name: 'int',
							},
						},
						{
							name: 'email',
							not_null: true,
							note: 'mail',
							pk: false,
							unique: true,
							type: {
								args: '255',
								schemaName: null,
								type_name: 'varchar(255)',
							},
						},
					],
				},
			],
		},
		{
			name: 'sales',
			refs: [],
			tables: [
				{
					name: 'orders',
					note: null,
					fields: [
						{ name: 'id', pk: false, type: { type_name: 'int' } },
						{
							name: 'user_id',
							pk: false,
							type: { type_name: 'int' },
						},
						{ name: 'line', pk: false, type: { type_name: 'int' } },
					],
					indexes: [
						{
							pk: true,
							columns: [
								{ type: 'column', value: 'id' },
								{ type: 'column', value: 'line' },
							],
						},
					],
				},
			],
		},
	],
};

const DBML = `
Table users [note: 'people'] {
  id int [pk, increment]
  email varchar(255) [not null, unique, note: 'mail']
}

Table sales.orders {
  id int [pk]
  user_id int [ref: > users.id]
}

Table tags { id int [pk] }

Ref: sales.orders.id <> tags.id
Ref: users.id - tags.id
`;

const column = (name: string) => ({
	isNotNull: false,
	isPrimary: false,
	isUnique: false,
	name,
	type: 'int',
});

const table = (id: string, columns: string[]) => ({
	id,
	columns: columns.map((name) => column(name)),
	name: id,
});

const shop: DbSchema = {
	refs: [
		{
			from: { column: 'id', table: 'users' },
			kind: '1-n',
			to: { column: 'user_id', table: 'orders' },
		},
		{
			from: { column: 'order_id', table: 'items' },
			kind: 'n-1',
			to: { column: 'id', table: 'orders' },
		},
		{
			from: { column: 'product_id', table: 'items' },
			kind: 'n-1',
			to: { column: 'id', table: 'products' },
		},
		{
			from: { column: 'parent_id', table: 'products' },
			kind: 'n-1',
			to: { column: 'id', table: 'products' },
		},
		{
			from: { column: 'id', table: 'users' },
			kind: '1-1',
			to: { column: 'nothing', table: 'orders' },
		},
		{
			from: { column: 'id', table: 'ghosts' },
			kind: '1-1',
			to: { column: 'id', table: 'users' },
		},
	],
	tables: [
		table('users', ['id', 'email', 'name']),
		table('orders', ['id', 'user_id', 'total']),
		table('items', ['id', 'order_id', 'product_id', 'quantity']),
		table('products', ['id', 'parent_id', 'name']),
		table('audit', ['id', 'at']),
		table('settings', ['key', 'value']),
		table('empty', []),
	],
};

const overlap = (a: TableBox, b: TableBox) =>
	a.x < b.x + b.width &&
	b.x < a.x + a.width &&
	a.y < b.y + b.height &&
	b.y < a.y + a.height;

describe('readDatabase', () => {
	test('maps tables, columns and relations of an exported database', () => {
		const schema = readDatabase(exported);

		// what was not said is no key of it
		expect(schema.tables).toEqual([
			{
				id: 'users',
				name: 'users',
				note: 'people',
				schema: undefined,
				columns: [
					{
						isNotNull: false,
						isPrimary: true,
						isUnique: false,
						name: 'id',
						note: undefined,
						type: 'int',
					},
					{
						isNotNull: true,
						isPrimary: false,
						isUnique: true,
						name: 'email',
						note: 'mail',
						type: 'varchar(255)',
					},
				],
			},
			expect.objectContaining({
				id: 'sales.orders',
				name: 'orders',
				schema: 'sales',
			}),
		]);
		expect(schema.refs).toStrictEqual([
			{
				from: { column: 'id', table: 'users' },
				kind: '1-n',
				to: { column: 'user_id', table: 'sales.orders' },
			},
		]);
	});

	test('takes the key of several columns from the indexes of the table', () => {
		const orders = readDatabase(exported).tables[1];

		expect(
			orders?.columns.map(({ isPrimary, name }) => [name, isPrimary]),
		).toStrictEqual([
			['id', true],
			['user_id', false],
			['line', true],
		]);
	});

	test('reads what the parser really gives for a text', () => {
		const schema = parseDbml(DBML);

		expect(schema.tables.map(({ id }) => id).toSorted()).toStrictEqual([
			'sales.orders',
			'tags',
			'users',
		]);

		const users = schema.tables.find(({ id }) => id === 'users');

		expect(users?.note).toBe('people');
		expect(users?.columns).toStrictEqual([
			expect.objectContaining({
				isPrimary: true,
				name: 'id',
				type: 'int',
			}),
			expect.objectContaining({
				isNotNull: true,
				isUnique: true,
				name: 'email',
				note: 'mail',
				type: 'varchar(255)',
			}),
		]);
		expect(schema.refs).toHaveLength(3);
		expect(schema.refs).toStrictEqual(
			expect.arrayContaining([
				expect.objectContaining({
					from: { column: 'id', table: 'users' },
					kind: '1-n',
					to: { column: 'user_id', table: 'sales.orders' },
				}),
				expect.objectContaining({
					from: { column: 'id', table: 'sales.orders' },
					kind: 'n-n',
					to: { column: 'id', table: 'tags' },
				}),
				expect.objectContaining({
					from: { column: 'id', table: 'users' },
					kind: '1-1',
					to: { column: 'id', table: 'tags' },
				}),
			]),
		);
	});

	test.each([
		undefined,
		null,
		'text',
		42,
		[],
		{},
		{ schemas: 'none' },
		{ schemas: [null, 3, { name: 7, refs: {}, tables: 'x' }] },
		{
			schemas: [
				{
					tables: [null, {}, { name: '' }, { fields: [{}] }],
					refs: [
						null,
						{},
						{ endpoints: [{}] },
						{ endpoints: [1, 2] },
					],
				},
			],
		},
	])('gives an empty schema for %j', (garbage) => {
		expect(readDatabase(garbage)).toStrictEqual({ refs: [], tables: [] });
	});

	test('keeps a table whose columns are not what is expected, without them', () => {
		const schema = readDatabase({
			schemas: [
				{
					name: 'public',
					tables: [{ fields: [null, { name: 3 }, 'x'], name: 'odd' }],
				},
			],
		});

		expect(schema.tables).toStrictEqual([
			expect.objectContaining({ id: 'odd', columns: [] }),
		]);
	});
});

describe('layoutDiagram', () => {
	test('gives the same diagram for the same schema', () => {
		expect(layoutDiagram(shop)).toStrictEqual(
			layoutDiagram(structuredClone(shop)),
		);
	});

	test('places every table once, in boxes that do not overlap', () => {
		const { height, tables, width } = layoutDiagram(shop);

		expect(tables.map(({ table: { id } }) => id).toSorted()).toStrictEqual(
			shop.tables.map(({ id }) => id).toSorted(),
		);

		for (const [index, box] of tables.entries()) {
			expect(box.height).toBe(
				HEADER_HEIGHT + box.table.columns.length * ROW_HEIGHT,
			);
			expect(box.x).toBeGreaterThanOrEqual(0);
			expect(box.y).toBeGreaterThanOrEqual(0);
			expect(box.x + box.width).toBeLessThanOrEqual(width);
			expect(box.y + box.height).toBeLessThanOrEqual(height);

			for (const other of tables.slice(index + 1))
				expect(overlap(box, other)).toBe(false);
		}
	});

	test('makes a table wide enough for its longest row', () => {
		const { tables } = layoutDiagram({
			refs: [],
			tables: [
				table('short', ['id']),
				table('long', ['a_really_long_column_name_that_needs_room']),
			],
		});
		const [short, long] = ['short', 'long'].map((id) =>
			tables.find((box) => box.table.id === id),
		);

		expect(long?.width).toBeGreaterThan(short?.width ?? 0);
	});

	test('anchors each relation on the rows of its two columns', () => {
		const { refs, tables } = layoutDiagram(shop);
		const boxOf = (id: string) => {
			const box = tables.find((candidate) => candidate.table.id === id);

			if (box === undefined) throw new Error(`no table ${id}`);

			return box;
		};
		const rowOf = (box: TableBox, name: string) =>
			box.y +
			HEADER_HEIGHT +
			(box.table.columns.findIndex((item) => item.name === name) + 0.5) *
				ROW_HEIGHT;

		// the relations to a table or a column that does not exist are left out
		expect(refs.map(({ ref }) => ref)).toStrictEqual(shop.refs.slice(0, 4));

		for (const { end, markers, path, ref, start } of refs) {
			const source = boxOf(ref.from.table);
			const target = boxOf(ref.to.table);

			expect(start.y).toBe(rowOf(source, ref.from.column));
			expect(end.y).toBe(rowOf(target, ref.to.column));
			expect([source.x, source.x + source.width]).toContain(start.x);
			expect([target.x, target.x + target.width]).toContain(end.x);
			expect(path.startsWith(`M ${start.x} ${start.y} L `)).toBe(true);
			expect(path.endsWith(` ${end.x} ${end.y}`)).toBe(true);
			expect(markers.map(({ label }) => label).join('-')).toBe(ref.kind);
		}
	});

	test('leaves each table by the edge that faces the other one', () => {
		const { refs, tables } = layoutDiagram({
			tables: [table('a', ['id']), table('b', ['id', 'a_id'])],
			refs: [
				{
					from: { column: 'id', table: 'a' },
					kind: '1-n',
					to: { column: 'a_id', table: 'b' },
				},
				{
					from: { column: 'a_id', table: 'b' },
					kind: 'n-1',
					to: { column: 'id', table: 'a' },
				},
			],
		});
		const [a, b] = tables;
		const [forth, back] = refs;

		expect(a?.table.id).toBe('a');
		expect(forth?.start.x).toBe((a?.x ?? 0) + (a?.width ?? 0));
		expect(forth?.end.x).toBe(b?.x);
		expect(forth?.markers[0].x).toBeGreaterThan(forth?.start.x ?? 0);
		expect(forth?.markers[1].x).toBeLessThan(forth?.end.x ?? 0);
		expect(back?.start.x).toBe(b?.x);
		expect(back?.end.x).toBe((a?.x ?? 0) + (a?.width ?? 0));
	});

	test('draws nothing for an empty schema', () => {
		expect(layoutDiagram({ refs: [], tables: [] })).toMatchObject({
			refs: [],
			tables: [],
		});
	});
});

describe('readParseError', () => {
	test('reads a problem that has no place, and any other error', () => {
		expect(readParseError({ diags: [{ message: 'Broken' }] })).toBe(
			'Broken',
		);
		expect(readParseError(new Error('No parser'))).toBe('No parser');
		expect(readParseError('odd')).toBe('odd');
	});
});

describe('touches', () => {
	test('tells the relations of a table from the others', () => {
		const [first] = shop.refs;

		expect(first && touches(first, 'users')).toBe(true);
		expect(first && touches(first, 'orders')).toBe(true);
		expect(first && touches(first, 'items')).toBe(false);
	});
});

describe('what a text says beyond its tables', () => {
	const schema = parseDbml(`
Enum state {
  open
  closed [note: 'done']
}
TablePartial base {
  id int [pk, increment]
  made timestamp [not null, default: \`now()\`]
}
Table users as U [headercolor: #3498db] {
  ~base
  email varchar [unique, not null]
  name varchar [default: 'anon']
  indexes { name }
}
Table orders {
  ~base
  made date
  user_id int [ref: > users.id]
  state state
}
TableGroup people [color: #00ff00] { users }
Note sticky { 'remember this, it is a long note that takes two lines' }
`);
	const table = (id: string) => schema.tables.find((one) => one.id === id);

	test('the columns of a partial are of the table, where it names it', () => {
		expect(table('users')?.columns.map(({ name }) => name)).toStrictEqual([
			'id',
			'made',
			'email',
			'name',
		]);
		// a column of the table itself is the one that counts
		expect(
			table('orders')?.columns.map(({ name, type }) => `${name} ${type}`),
		).toStrictEqual(['id int', 'made date', 'user_id int', 'state state']);
	});

	test('a column says how it is filled and what it points at', () => {
		const [id, made, email, name] = table('users')?.columns ?? [];

		expect(id).toMatchObject({ isIncrement: true, isPrimary: true });
		expect(made?.default).toBe('`now()`');
		expect(name).toMatchObject({ default: "'anon'", isIndexed: true });
		expect(flagsOf(email!)).toBe('NN U');
		expect(flagsOf(id!)).toBe('AI');
		expect(
			table('orders')?.columns.find((one) => one.name === 'user_id')
				?.isForeign,
		).toBe(true);
		expect(table('users')?.line).toBe(10);
		expect(email?.line).toBe(12);
	});

	test('an enum is a box of its own, tied to the columns that are of it', () => {
		expect(table('enum:state')).toMatchObject({
			kind: 'enum',
			name: 'state',
		});
		expect(schema.refs.filter(({ isSoft }) => isSoft)).toStrictEqual([
			{
				from: { column: 'state', table: 'orders' },
				isSoft: true,
				kind: 'n-1',
				to: { column: '', table: 'enum:state' },
			},
		]);
		expect(layoutDiagram(schema).refs.some(({ ref }) => ref.isSoft)).toBe(
			true,
		);
	});

	test('a group takes the room of its tables, and a note the one of its lines', () => {
		expect(table('users')).toMatchObject({
			alias: 'U',
			color: '#3498db',
			group: 'people',
		});

		const diagram = layoutDiagram(schema);
		const users = diagram.tables.find((box) => box.table.id === 'users');
		const [zone] = diagram.groups;

		expect(zone?.group.name).toBe('people');
		expect(zone?.x).toBeLessThan(users?.x ?? 0);
		expect(zone?.y).toBeLessThan(users?.y ?? 0);
		expect(
			diagram.tables.find((box) => box.table.kind === 'note')?.lines,
		).toHaveLength(2);
	});

	test('an end that may have none is still one or many', () => {
		const [ref] = readDatabase({
			schemas: [
				{
					name: 'public',
					refs: [
						{
							endpoints: [
								{
									fieldNames: ['id'],
									relation: '0..1',
									tableName: 'a',
								},
								{
									fieldNames: ['a'],
									relation: '0..*',
									tableName: 'b',
								},
							],
						},
					],
					tables: [],
				},
			],
		}).refs;

		expect(ref).toMatchObject({ kind: '1-n', optional: [true, true] });
	});
});

describe('where the person left the boxes', () => {
	const schema = parseDbml('Table a { id int }\nTable b { id int }');

	test('a box is where it was left, folded to its head when it is', () => {
		const diagram = layoutDiagram(schema, {
			folded: ['b'],
			tables: { a: { x: -300, y: 40 } },
		});
		const [a, b] = diagram.tables;

		expect(a).toMatchObject({ x: -300, y: 40 });
		expect(b).toMatchObject({ height: 32, isFolded: true });
		// what is before the start is of the drawing too
		expect(diagram.x).toBeLessThan(-300);
	});

	test('it is kept in order, in whole numbers, without what is gone', () => {
		const text = writeLayout(
			{
				folded: ['gone', 'b'],
				tables: {
					b: { x: 1.4, y: 2.6 },
					a: { x: 0, y: 0 },
					gone: { x: 1, y: 1 },
				},
			},
			schema,
		);

		expect(JSON.parse(text)).toStrictEqual({
			folded: ['b'],
			tables: { a: { x: 0, y: 0 }, b: { x: 1, y: 3 } },
			version: 1,
		});
		expect(text.indexOf('"a"')).toBeLessThan(text.indexOf('"b"'));
		expect(readLayout(text)).toStrictEqual({
			folded: ['b'],
			tables: { a: { x: 0, y: 0 }, b: { x: 1, y: 3 } },
		});
		expect(readLayout('not json')).toStrictEqual({
			folded: [],
			tables: {},
		});
	});

	test('a text is looked for in tables and columns, and a table has its own around', () => {
		const shop = parseDbml(
			'Table users { id int }\nTable orders { user_id int [ref: > users.id] }\nTable tags { id int }',
		);

		expect(findInSchema(shop, 'USER')).toStrictEqual([
			{ table: 'users' },
			{ column: 'user_id', table: 'orders' },
		]);
		expect([...around(shop, 'users')].toSorted()).toStrictEqual([
			'orders',
			'users',
		]);
	});
});
