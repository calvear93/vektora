import { expect, test } from 'vitest';
import { mergeDbml, readSchemaFile, readText } from './dbml.merge.ts';
import { parseDbml, problemsOf } from './dbml.parse.ts';
import { drawSql } from './sql.read.ts';

const HERE = `// mine
Table a [headercolor: #ff0000] {
  id int [pk]
}
Table b { id int [pk, ref: > a.id] }
`;
const SQL = `CREATE TABLE a (id int PRIMARY KEY, more int);
CREATE TABLE b (id int PRIMARY KEY REFERENCES a (id));
CREATE TABLE c (id int PRIMARY KEY, a_id int REFERENCES a (id), more int);
CREATE VIEW seen AS SELECT 1;`;

test('only what it lacks is brought, and what it has is not touched', () => {
	const { added, known, text } = mergeDbml(HERE, true, drawSql(SQL).text);
	const schema = parseDbml(text, true);

	expect({ added, known }).toStrictEqual({
		added: ['c', 'view:seen'],
		known: 2,
	});
	expect(text.startsWith(HERE.trimEnd())).toBe(true);
	expect(problemsOf(text, true)).toStrictEqual([]);
	expect(schema.refs).toHaveLength(2);
});

test('a relation to a column that is not here is left out', () => {
	const { text } = mergeDbml(
		HERE,
		true,
		drawSql(`${SQL}
ALTER TABLE c ADD CONSTRAINT x FOREIGN KEY (more) REFERENCES a (more);`).text,
	);

	expect(problemsOf(text, true)).toStrictEqual([]);
	expect(parseDbml(text, true).tables).toHaveLength(4);
});

test('in a plain DBML, what is only of the other goes in comments', () => {
	const { text } = mergeDbml(HERE, false, drawSql(SQL).text);

	expect(text).toContain('// @vektora');
	expect(problemsOf(text)).toStrictEqual([]);
	expect(parseDbml(text).tables.map(({ id }) => id)).toContain('view:seen');
});

test('when it has all of it, it stays as it is', () => {
	const { added, text } = mergeDbml(HERE, true, 'Table a { id int }\n');

	expect(added).toStrictEqual([]);
	expect(text).toBe(HERE);
	expect(mergeDbml('', false, 'Table a { id int }').text).toBe(
		'Table a { id int }\n',
	);
});

test('a script in UTF-16 is read, and so is a diagram', async () => {
	const text = 'CREATE TABLE [dbo].[Niño] ([Id] int)';
	const bytes = new Uint8Array(text.length * 2 + 2);

	bytes.set([0xff, 0xfe]);
	for (let at = 0; at < text.length; at++)
		bytes.set([text.codePointAt(at)! % 256, 0], at * 2 + 2);

	const read = await readText(new Blob([bytes]));

	expect(read).toBe(text);
	expect((await readSchemaFile('a.sql', read)).schema.tables[0]?.id).toBe(
		'Niño',
	);
	expect(
		(await readSchemaFile('a.dbml', 'Table x { id int }')).schema.tables,
	).toHaveLength(1);
});

test('a relation with a table that is only here is kept, if it fits', () => {
	const { loose, text } = drawSql(
		`CREATE TABLE d (x int REFERENCES a (id), y int REFERENCES a (nothing), z int REFERENCES gone (id));`,
	);
	const merged = mergeDbml(HERE, true, text, loose);

	expect(loose).toHaveLength(3);
	expect(problemsOf(merged.text, true)).toStrictEqual([]);
	expect(merged.text).toMatch(/\n{2}Ref: d\.x > a\.id\n$/u);
});
