import { describe, expect, test } from 'vitest';
import { type DbmlEdit, editDbml, needsVdbml } from './dbml.edit.ts';
import { type DbRef } from './dbml.model.ts';
import { parseDbml } from './dbml.parse.ts';

const TEXT = `// what is sold
Table sales.clients as C [headercolor: #2e62c9] { // the people
  id bigint [pk] // its key
  "full name" varchar(120) [not null, note: 'as it is written']
  state sales.client_state

  indexes {
    (id, state) [name: 'ix']
    state
  }
}

Table sales.bills {
  id bigint [pk]
  client_id bigint [not null, ref: > sales.clients.id]
  seller_id bigint
}

/* kept as it is */
Ref by_seller: sales.bills.seller_id > C.id [delete: cascade]

Enum sales.client_state {
  active
  blocked
}

TableGroup billing [color: #112233] {
  sales.bills
  sales.clients
}

Note hello {
  'a note'
}
`;

const OWN = `${TEXT}
View sales.v_month [tags: [reports], color: #0d7fa8] {
  month date
  total decimal(14,2) [note: 'all of it']
  uses: [sales.bills]
  body: \`\`\`sql
    SELECT month, SUM(total)
      FROM sales.bills
  \`\`\`
}

Procedure sales.close {
  in period date
  out total decimal(12,2)
  uses: [sales.bills, sales.v_month]
}

Type sales.rut {
  base: varchar(12)
}

Trigger sales.tr {
  after insert, update
  on: [sales.bills]
}
`;

const after = (edit: DbmlEdit, text = TEXT, isExtended = false) =>
	editDbml(text, isExtended, edit).text;

/** What a text lost, and what it has that is new, line by line. */
const change = (edit: DbmlEdit, text = TEXT, isExtended = false) => {
	const before = text.split('\n');
	const now = after(edit, text, isExtended).split('\n');
	const count = (lines: string[], line: string) =>
		lines.filter((one) => one === line).length;

	return {
		lost: before.filter((line) => count(now, line) < count(before, line)),
		made: now.filter((line) => count(before, line) < count(now, line)),
	};
};

const refOf = (text: string, column: string, isExtended = false): DbRef => {
	const ref = parseDbml(text, isExtended).refs.find(
		({ from, isSoft, to }) =>
			!isSoft && (from.column === column || to.column === column),
	);

	if (!ref) throw new Error('no such relation');

	return ref;
};

const clients = 'sales.clients';
const bills = 'sales.bills';

describe('a box', () => {
	test('is made at the end, with its schema, and known by its name', () => {
		const made = editDbml(TEXT, false, {
			do: 'add',
			kind: 'table',
			name: 'new one',
			schema: 'sales',
		});

		expect(made.id).toBe('sales.new one');
		expect(made.text).toBe(
			`${TEXT.trimEnd()}\n\nTable sales."new one" {\n  id bigint [pk]\n}\n`,
		);
	});

	test('of any kind is one that can be read again', () => {
		for (const kind of [
			'table',
			'enum',
			'note',
			'view',
			'function',
			'procedure',
			'trigger',
			'sequence',
			'type',
		] as const) {
			const { id, text } = editDbml('', true, {
				do: 'add',
				kind,
				name: 'one',
				text: 'x',
			});

			expect(
				parseDbml(text, true).tables.map((one) => one.id),
			).toStrictEqual([id]);
		}
	});

	test('takes another name wherever it is told of', () => {
		expect(
			change({ do: 'rename', id: bills, name: 'invoices' }, OWN, true),
		).toStrictEqual({
			lost: [
				'Table sales.bills {',
				'Ref by_seller: sales.bills.seller_id > C.id [delete: cascade]',
				'  sales.bills',
				'  uses: [sales.bills]',
				'  uses: [sales.bills, sales.v_month]',
				'  on: [sales.bills]',
			],
			made: [
				'Table sales.invoices {',
				'Ref by_seller: sales.invoices.seller_id > C.id [delete: cascade]',
				'  sales.invoices',
				'  uses: [sales.invoices]',
				'  uses: [sales.invoices, sales.v_month]',
				'  on: [sales.invoices]',
			],
		});
	});

	test('an enum and a type take their columns with them', () => {
		expect(
			change({ do: 'rename', id: 'enum:sales.client_state', name: 'st' }),
		).toStrictEqual({
			lost: ['  state sales.client_state', 'Enum sales.client_state {'],
			made: ['  state sales.st', 'Enum sales.st {'],
		});
	});

	test('of another schema, or with a name that is taken', () => {
		expect(
			after({ do: 'rename', id: clients, name: 'clients', schema: '' }),
		).toContain('Table clients as C [');
		expect(() =>
			after({ do: 'rename', id: clients, name: 'bills' }),
		).toThrow('taken');
		expect(() => after({ do: 'rename', id: clients, name: ' ' })).toThrow(
			'empty',
		);
	});

	test('goes with its relations, its place in a group and who uses it', () => {
		const text = after({ do: 'remove', ids: [clients] }, OWN, true);
		const schema = parseDbml(text, true);

		expect(text).toContain('  client_id bigint [not null]\n');
		expect(text).not.toContain('by_seller');
		expect(text).toContain('/* kept as it is */');
		expect(schema.groups?.[0]?.tables).toStrictEqual([bills]);

		const without = after({ do: 'remove', ids: [bills] }, OWN, true);

		expect(without).toContain('  uses: [sales.v_month]\n');
		expect(without).not.toContain('sales.bills]');
	});

	test('several go at once, and a group with nobody goes too', () => {
		const text = after({ do: 'remove', ids: [bills, clients] });

		expect(text).not.toContain('TableGroup');
		expect(parseDbml(text).tables.map(({ id }) => id)).toStrictEqual([
			'enum:sales.client_state',
			'note:hello',
		]);
	});

	test('is copied without its short name, that is of the first', () => {
		const { id, text } = editDbml(TEXT, false, {
			do: 'duplicate',
			id: clients,
			name: 'clients_copy',
		});

		expect(id).toBe('sales.clients_copy');
		expect(text).toContain(
			'Table sales.clients_copy [headercolor: #2e62c9] { // the people',
		);
	});

	test('has a colour, changed or taken away, and one that had none', () => {
		expect(
			change({ color: '#ff0000', do: 'color', ids: [clients, bills] })
				.made,
		).toStrictEqual([
			'Table sales.clients as C [headercolor: #ff0000] { // the people',
			'Table sales.bills [headercolor: #ff0000] {',
		]);
		expect(
			change({ color: null, do: 'color', ids: [clients] }).made,
		).toStrictEqual(['Table sales.clients as C { // the people']);
	});

	test('has a note, in its place', () => {
		expect(
			change({ do: 'note', id: bills, text: "it's\ntwo" }).made,
		).toStrictEqual([String.raw`  Note: '''it\'s`, "two'''"]);
		expect(
			after(
				{ do: 'note', id: bills, text: '' },
				after({ do: 'note', id: bills, text: 'x' }),
			),
		).toBe(TEXT);
		expect(
			change({ do: 'note', id: 'note:hello', text: 'bye' }).made,
		).toStrictEqual(["  'bye'"]);
	});
});

describe('a column', () => {
	const id = clients;

	test('is added after the last one', () => {
		expect(
			change({ column: 'mail', do: 'column.add', id }).made,
		).toStrictEqual(['  mail varchar(50)']);
		expect(
			after(
				{ column: 'b', do: 'column.add', id: 'a' },
				'Table a { x int }',
			),
		).toBe('Table a { x int\n  b varchar(50) }');
		expect(
			change({
				column: 'gone',
				do: 'column.add',
				id: 'enum:sales.client_state',
			}).made,
		).toStrictEqual(['  gone']);
	});

	test('takes another name in its relations and its indexes', () => {
		expect(
			change({ column: 'id', do: 'column.rename', id, name: 'key no' }),
		).toStrictEqual({
			lost: [
				'  id bigint [pk] // its key',
				"    (id, state) [name: 'ix']",
				'  client_id bigint [not null, ref: > sales.clients.id]',
				'Ref by_seller: sales.bills.seller_id > C.id [delete: cascade]',
			],
			made: [
				'  "key no" bigint [pk] // its key',
				`    ("key no", state) [name: 'ix']`,
				'  client_id bigint [not null, ref: > sales.clients."key no"]',
				'Ref by_seller: sales.bills.seller_id > C."key no" [delete: cascade]',
			],
		});
	});

	test('of a relation over several', () => {
		const text =
			'Table a {\n  x int\n  y int\n}\nTable b {\n  x int\n  y int\n}\nRef: a.(x, y) > b.(x, y)\n';

		expect(
			change(
				{ column: 'x', do: 'column.rename', id: 'b', name: 'z' },
				text,
			).made,
		).toStrictEqual(['  z int', 'Ref: a.(x, y) > b.(z, y)']);
	});

	test('has another type, and marks that come and go', () => {
		expect(
			change({ column: 'id', do: 'column.type', id, type: 'uuid' }).made,
		).toStrictEqual(['  id uuid [pk] // its key']);

		const flag = (
			column: string,
			name: 'not null' | 'pk' | 'unique',
			isOn: boolean,
		) => change({ column, do: 'column.flag', flag: name, id, isOn }).made;

		expect(flag('id', 'pk', false)).toStrictEqual([
			'  id bigint // its key',
		]);
		expect(flag('id', 'unique', true)).toStrictEqual([
			'  id bigint [pk, unique] // its key',
		]);
		expect(flag('state', 'not null', true)).toStrictEqual([
			'  state sales.client_state [not null]',
		]);
		expect(flag('full name', 'not null', false)).toStrictEqual([
			`  "full name" varchar(120) [note: 'as it is written']`,
		]);
	});

	test('has a default and a note', () => {
		expect(
			change({
				column: 'state',
				do: 'column.set',
				id,
				key: 'default',
				value: "'active'",
			}).made,
		).toStrictEqual(["  state sales.client_state [default: 'active']"]);
	});

	test('goes to another place, with its remark', () => {
		const names = (text: string) =>
			parseDbml(text)
				.tables.find((one) => one.id === id)
				?.columns.map(({ name }) => name);
		const last = after({ column: 'id', do: 'column.move', id });

		expect(names(last)).toStrictEqual(['full name', 'state', 'id']);
		expect(last).toContain('  id bigint [pk] // its key\n');
		expect(
			names(
				after({
					before: 'id',
					column: 'state',
					do: 'column.move',
					id,
				}),
			),
		).toStrictEqual(['state', 'id', 'full name']);
	});

	test('goes with the relations it has', () => {
		expect(
			change({ column: 'seller_id', do: 'column.remove', id: bills })
				.lost,
		).toStrictEqual([
			'  seller_id bigint',
			'Ref by_seller: sales.bills.seller_id > C.id [delete: cascade]',
		]);
	});

	test('that something else still needs stays, and it is told why', () => {
		// an index has it
		expect(() =>
			after({ column: 'state', do: 'column.remove', id }),
		).toThrow(/state/u);
	});
});

describe('a relation', () => {
	test('is written at the end, and not twice', () => {
		const add: DbmlEdit = {
			do: 'ref.add',
			from: { column: 'id', table: bills },
			kind: '1-1',
			to: { column: 'full name', table: clients },
		};

		expect(change(add).made).toContain(
			'Ref: sales.bills.id - sales.clients."full name"',
		);
		expect(() => after(add, after(add))).toThrow('taken');
	});

	test('of its own changes in its place', () => {
		const ref = refOf(TEXT, 'seller_id');

		expect(change({ do: 'ref.kind', kind: 'n-n', ref }).made).toStrictEqual(
			['Ref by_seller: sales.bills.seller_id <> C.id [delete: cascade]'],
		);
		expect(
			change({ do: 'ref.set', key: 'color', ref, value: '#ff0000' }).made,
		).toStrictEqual([
			'Ref by_seller: sales.bills.seller_id > C.id [delete: cascade, color: #ff0000]',
		]);
		expect(
			change({ do: 'ref.set', key: 'delete', ref, value: null }).made,
		).toStrictEqual(['Ref by_seller: sales.bills.seller_id > C.id']);
	});

	test('written in a column is taken out of it to have more', () => {
		const ref = refOf(TEXT, 'client_id');

		expect(
			change({
				do: 'ref.set',
				key: 'delete',
				ref,
				value: 'set null',
			}).made.filter((line) => line !== ''),
		).toStrictEqual([
			'  client_id bigint [not null]',
			'Ref: sales.bills.client_id > sales.clients.id [delete: set null]',
		]);
		expect(change({ do: 'ref.remove', ref }).made).toStrictEqual([
			'  client_id bigint [not null]',
		]);
	});
});

describe('a group', () => {
	test('takes tables from another, has a name and a colour, and goes', () => {
		const text = after({ do: 'group', ids: [clients], name: 'people' });

		expect(
			parseDbml(text).groups?.map(({ name, tables }) => [name, tables]),
		).toStrictEqual([
			['billing', [bills]],
			['people', [clients]],
		]);
		expect(
			change({ do: 'group', ids: [clients], name: null }).lost,
		).toStrictEqual(['  sales.clients']);
		expect(
			change({ do: 'group.rename', name: 'billing', to: 'the money' })
				.made,
		).toStrictEqual(['TableGroup "the money" [color: #112233] {']);
		expect(
			change({ color: null, do: 'group.color', name: 'billing' }).made,
		).toStrictEqual(['TableGroup billing {']);
		expect(after({ do: 'group.remove', name: 'billing' })).not.toContain(
			'billing',
		);
	});
});

describe('what is only of .vdbml', () => {
	test('is not written in a plain one', () => {
		const tags: DbmlEdit = { do: 'tags', id: clients, tags: ['a'] };

		expect(needsVdbml(tags)).toBe(true);
		expect(needsVdbml({ color: '#fff', do: 'color', ids: [clients] })).toBe(
			false,
		);
		expect(() => after(tags)).toThrow('vdbml');
	});

	test('tags and flows, beside the settings of DBML', () => {
		const tagged = after(
			{ do: 'tags', id: clients, tags: ['main', 'to see'] },
			TEXT,
			true,
		);

		expect(tagged).toContain(
			'[headercolor: #2e62c9, tags: [main, "to see"]]',
		);
		expect(
			parseDbml(tagged, true).tables.find(({ id }) => id === clients)
				?.tags,
		).toStrictEqual(['main', 'to see']);
		expect(after({ do: 'tags', id: clients, tags: [] }, tagged, true)).toBe(
			TEXT,
		);

		const ref = refOf(TEXT, 'seller_id', true);
		const flowing = after(
			{ do: 'ref.set', key: 'animate', ref, value: 'true' },
			TEXT,
			true,
		);

		expect(flowing).toContain('[delete: cascade, animate: true]');
		expect(refOf(flowing, 'seller_id', true).isAnimated).toBe(true);
	});

	test('a routine has its code, its parameters and what it uses', () => {
		const id = 'procedure:sales.close';
		const coded = after(
			{ do: 'body', id, text: 'UPDATE a\n  SET b = 1;' },
			OWN,
			true,
		);

		expect(
			parseDbml(coded, true).tables.find((one) => one.id === id)?.body,
		).toBe('UPDATE a\n  SET b = 1;');
		expect(
			change(
				{ column: 'who', do: 'column.add', id, type: 'int' },
				OWN,
				true,
			).made,
		).toStrictEqual(['  in who int']);
		expect(
			change(
				{ column: 'total', do: 'column.rename', id, name: 'sum' },
				OWN,
				true,
			).made,
		).toStrictEqual(['  out sum decimal(12,2)']);
		expect(
			change({ do: 'uses', id, names: ['sales.clients'] }, OWN, true)
				.made,
		).toStrictEqual(['  uses: [sales.clients]']);
	});

	test('a type has its base, and a trigger when it goes off', () => {
		expect(
			change(
				{
					column: 'base',
					do: 'column.type',
					id: 'type:sales.rut',
					type: 'char(12)',
				},
				OWN,
				true,
			).made,
		).toStrictEqual(['  base: char(12)']);
		expect(
			change(
				{
					column: 'after insert, update',
					do: 'column.rename',
					id: 'trigger:sales.tr',
					name: 'before delete',
				},
				OWN,
				true,
			).made,
		).toStrictEqual(['  before delete']);
	});
});

test('the lines of a file of Windows keep ending as they did', () => {
	const text = after(
		{ column: 'mail', do: 'column.add', id: clients },
		TEXT.replaceAll('\n', '\r\n'),
	);

	expect(text.replaceAll('\r\n', '')).not.toContain('\n');
	expect(text).toContain('\r\n  mail varchar(50)\r\n');
});
