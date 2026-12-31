import { expect, test } from 'vitest';
import { sqlNames, wordsFor } from './names.model.ts';

const column = (name: string) => ({
	name,
	nullable: true,
	primaryKey: false,
	type: 'text',
});
const TABLES = [
	{
		columns: [column('id'), column('name')],
		schema: 'public',
		table: 'people',
	},
	{ columns: [column('at')], schema: 'public', table: 'visits' },
	{ columns: [column('x')], schema: '', table: 'odd-one' },
];

test('a table is completed with its schema and without it', () => {
	const names = sqlNames(TABLES);
	const labels = (one: unknown) =>
		(one as Array<{ label: string }>).map(({ label }) => label);

	expect(Object.keys(names)).toStrictEqual([
		'public',
		'people',
		'visits',
		'odd-one',
	]);
	expect(labels(names.people?.children)).toStrictEqual(['id', 'name']);
	expect(Object.keys(names.public?.children ?? {})).toStrictEqual([
		'people',
		'visits',
	]);
});

test('a column says its type, its table and what it points at', () => {
	const [table] = TABLES;
	const names = sqlNames(
		[
			{
				...table!,
				columns: [
					{ ...column('Id'), primaryKey: true },
					{ ...column('owner'), foreignKey: 'public.owners.id' },
				],
			},
		],
		undefined,
		(name) => (name === 'Id' ? '"Id"' : name),
	);

	expect(names.people?.children).toMatchObject([
		{ apply: '"Id"', kind: 'key', origin: 'people', sign: 'text' },
		{ kind: 'foreign', label: 'owner', origin: '→ owners.id' },
	]);
});

test('MongoDB: a collection, what is asked of it, and its fields', () => {
	expect(wordsFor('mongodb', 'db.pe', TABLES)).toStrictEqual({
		options: ['people', 'visits'],
		typed: 2,
	});
	expect(wordsFor('mongodb', 'db.people.fi', TABLES)?.options).toContain(
		'find({})',
	);
	expect(wordsFor('mongodb', 'db.people.find({ na', TABLES)).toStrictEqual({
		options: ['id', 'name'],
		typed: 2,
	});
	expect(wordsFor('mongodb', 'let a', TABLES)).toBeUndefined();
});

test('Redis: a command at the beginning of a line only', () => {
	expect(wordsFor('redis', 'hg', [])).toMatchObject({ typed: 2 });
	expect(wordsFor('redis', 'GET us', [])).toBeUndefined();
});
