import { describe, expect, test } from 'vitest';
import { boxAtLine } from './dbml.model.ts';
import { parseDbml, problemsOf } from './dbml.parse.ts';

const DBML = `
Table users [note: 'who signs in'] {
  id int [pk, increment]
  name varchar [not null, unique, note: 'shown to others']
}

Table app.posts {
  id int [pk]
  user_id int [ref: > users.id]
}

Table likes {
  user_id int
  post_id int
  indexes { (user_id, post_id) [pk] }
}

Ref: likes.post_id > app.posts.id
`;

describe('reading a DBML text', () => {
	test('gives its tables, with their schema, keys and notes', () => {
		const { tables } = parseDbml(DBML);

		expect(tables.map(({ id }) => id)).toStrictEqual([
			'users',
			'likes',
			'app.posts',
		]);
		expect(tables[0]).toMatchObject({
			name: 'users',
			note: 'who signs in',
		});
		expect(tables[0]?.columns[1]).toMatchObject({
			name: 'name',
			note: 'shown to others',
		});
		expect(tables[0]?.columns[0]).toMatchObject({ isPrimary: true });
		expect(tables[2]).toMatchObject({ name: 'posts', schema: 'app' });
		// a key of two columns, said in the indexes
		expect(
			tables[1]?.columns.map(({ isPrimary }) => isPrimary),
		).toStrictEqual([true, true]);
	});

	test('gives the relations written in a column and on their own', () => {
		const { refs } = parseDbml(DBML);

		expect(refs).toHaveLength(2);
		expect(
			refs.map(({ from, to }) => [from.table, to.table].sort().join(' ')),
		).toStrictEqual(['app.posts users', 'app.posts likes']);
	});

	test('says where the first problem of a text is, and what it is', () => {
		expect(() => parseDbml('Table users {\n  id\n}')).toThrow(
			'2:3 A column must have a type',
		);
		expect(() => parseDbml('Table users {\n  id int')).toThrow(/^2:\d+ /u);
	});

	test('gives every problem of a text, in the order it is written', () => {
		const text = 'Table a {\n  id\n}\nRef: a.id > b.id\n';
		const problems = problemsOf(text);

		expect(problems.length).toBeGreaterThan(1);
		expect(problems[0]).toMatchObject({
			message: 'A column must have a type',
		});
		expect(text.slice(problems[0]?.from, problems[0]?.to)).toBe('id');
		expect(problems.map(({ from }) => from)).toStrictEqual(
			problems.map(({ from }) => from).toSorted((a, b) => a - b),
		);
		expect(problemsOf(DBML)).toStrictEqual([]);
	});

	test('tells a relation that is turned off, and the box a line is in', () => {
		const schema = parseDbml(
			'Table a {\n  id int\n}\n\nTable b {\n  a_id int\n}\nRef: a.id < b.a_id [inactive]',
		);

		expect(schema.refs).toMatchObject([{ isInactive: true }]);
		expect(boxAtLine(schema, 2)).toStrictEqual({
			column: 'id',
			table: 'a',
		});
		expect(boxAtLine(schema, 3)).toStrictEqual({ table: 'a' });
		expect(boxAtLine(schema, 4)).toBeUndefined();
		expect(boxAtLine(schema, 5)).toStrictEqual({ table: 'b' });
	});

	test('a text with nothing in it has no table', () => {
		expect(parseDbml('')).toStrictEqual({ refs: [], tables: [] });
	});
});
