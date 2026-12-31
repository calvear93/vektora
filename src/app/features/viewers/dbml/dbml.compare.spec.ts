import { expect, test } from 'vitest';
import { compareSchemas } from './dbml.compare.ts';
import { parseDbml } from './dbml.parse.ts';

const HERE = `Table a [headercolor: #ff0000] {
  id int [pk]
  name varchar(20) [not null]
  b_id int
  indexes { (name) [unique] }
}
Table b { id int [pk] }
Table fresh { id int }
Ref: a.b_id > b.id [delete: cascade]
Note loose { 'only a note' }
Procedure p { in x int
  body: 'SELECT  1' }`;
const read = (text: string) => parseDbml(text, true);

test('two that say the same, written in another way, are alike', () => {
	const other = HERE.replace(' [headercolor: #ff0000]', '')
		.replace('Ref: a.b_id > b.id', 'Ref named: b.id < a.b_id')
		.replace('varchar(20)', 'VARCHAR(20)')
		.replace("Note loose { 'only a note' }", '')
		.replace('SELECT  1', 'SELECT 1');

	expect(compareSchemas(read(HERE), read(other))).toStrictEqual([]);
});

test('what is here, what is there, and what changed', () => {
	const other = HERE.replace('varchar(20) [not null]', 'text')
		.replace('  b_id int\n', '  b_id int\n  gone int\n')
		.replace('[unique]', '')
		.replace('delete: cascade', 'delete: set null')
		.replace('Table fresh', 'Table old')
		.replace('SELECT  1', 'SELECT 2');
	const changes = compareSchemas(read(HERE), read(other));

	expect(changes.map(({ id, kind }) => [id, kind])).toStrictEqual([
		['a', 'changed'],
		['fresh', 'added'],
		['old', 'removed'],
		['procedure:p', 'changed'],
	]);
	expect(changes[0]?.parts).toStrictEqual([
		{
			here: 'varchar(20) NN',
			kind: 'changed',
			name: 'name',
			part: 'column',
			there: 'text',
		},
		{ kind: 'removed', name: 'gone', part: 'column', there: 'int' },
		{
			here: 'unique',
			kind: 'changed',
			name: 'name',
			part: 'index',
			there: '',
		},
		{
			here: 'n-1, delete: cascade',
			kind: 'changed',
			name: 'b_id → b.id',
			part: 'relation',
			there: 'n-1, delete: set null',
		},
	]);
	expect(changes[3]?.parts).toStrictEqual([
		{ kind: 'changed', name: '', part: 'code' },
	]);
});
