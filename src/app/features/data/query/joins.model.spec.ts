import { expect, test } from 'vitest';
import { type DbTableColumns } from '../../../ipc/ipc.model.ts';
import { joinsAt } from './joins.model.ts';

const column = (name: string, foreignKey?: string) => ({
	foreignKey,
	name,
	nullable: false,
	primaryKey: name === 'id',
	type: 'int',
});
const TABLES: DbTableColumns[] = [
	{ columns: [column('id')], schema: 'sales', table: 'customers' },
	{
		columns: [column('id'), column('customer_id', 'sales.customers.id')],
		schema: 'sales',
		table: 'invoices',
	},
	{
		columns: [column('id'), column('invoice_id', 'sales.invoices.id')],
		schema: 'sales',
		table: 'invoice_lines',
	},
];

test('a join is offered by the keys that go out and the ones that come in', () => {
	const found = joinsAt('SELECT * FROM sales.invoices f JOIN ', TABLES);

	expect(found?.typed).toBe(0);
	expect(found?.offers.map(({ insert }) => insert)).toStrictEqual([
		'customers c ON c.id = f.customer_id',
		'invoice_lines il ON il.invoice_id = f.id',
	]);
});

test('what is typed is taken over, and a name that is taken is not given twice', () => {
	const found = joinsAt('select * from customers i left join inv', TABLES);

	expect(found?.typed).toBe(3);
	expect(found?.offers.map(({ insert }) => insert)).toStrictEqual([
		'invoices i2 ON i2.customer_id = i.id',
	]);
});

test('after ON, how the last one goes with the ones before', () => {
	expect(
		joinsAt('from invoices f join customers c on ', TABLES)?.offers[0]
			?.insert,
	).toBe('c.id = f.customer_id');
});

test('nowhere else, and with no key there is none', () => {
	expect(joinsAt('select * from invoices', TABLES)).toBeUndefined();
	expect(joinsAt('from nothing join ', TABLES)?.offers).toStrictEqual([]);
});

test('names are written as the engine needs them', () => {
	expect(
		joinsAt('from invoice_lines l join ', TABLES, (name) => `"${name}"`)
			?.offers[0]?.insert,
	).toBe('"invoices" i ON i."id" = l."invoice_id"');
});
