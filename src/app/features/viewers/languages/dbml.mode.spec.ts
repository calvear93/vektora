import { StringStream } from '@codemirror/language';
import { describe, expect, test } from 'vitest';
import { dbml, vdbml } from './dbml.mode.ts';

/** What each piece of a text is read as. */
const read = (text: string, mode = dbml) => {
	const state = mode.startState!(2);
	const pieces: [string, string | null][] = [];

	for (const line of text.split('\n')) {
		const stream = new StringStream(line, 2, 2);

		while (!stream.eol()) {
			stream.start = stream.pos;

			const kind = mode.token(stream, state);

			if (stream.current().trim() !== '')
				pieces.push([stream.current(), kind]);
		}
	}

	return pieces;
};

const named = (text: string) => read(text).filter(([, kind]) => kind !== null);

test('a .vdbml has blocks of its own, and code in them', () => {
	const text =
		'Procedure s.p [tags: [a]] {\n  in x date\n  body: ```sql\n  SELECT {\n  ```\n}';

	expect(read(text, vdbml).filter(([, kind]) => kind !== null)).toStrictEqual(
		[
			['Procedure', 'keyword'],
			['s', 'variableName.definition'],
			['p', 'variableName.definition'],
			['[', 'squareBracket'],
			['tags', 'attributeName'],
			['[', 'squareBracket'],
			['a', 'variableName'],
			[']', 'squareBracket'],
			[']', 'squareBracket'],
			['{', 'brace'],
			['in', 'keyword'],
			['x', 'propertyName'],
			['date', 'typeName'],
			['body', 'propertyName'],
			['```', 'string.special'],
			['sql', 'string.special'],
			['  SELECT {', 'string.special'],
			['  ```', 'string.special'],
			['}', 'brace'],
		],
	);
	// they are plain names in a DBML
	expect(read(text)[0]).toStrictEqual(['Procedure', 'variableName']);
});

describe('the grammar of DBML', () => {
	test('a block is named, and in it a line is a column and its type', () => {
		expect(
			named(
				"Table core.users as U {\n  id int [pk, not null]\n  name varchar(40) [default: 'x', note: 'n']\n}",
			),
		).toStrictEqual([
			['Table', 'keyword'],
			['core', 'variableName.definition'],
			['users', 'variableName.definition'],
			['as', 'keyword'],
			['U', 'variableName.definition'],
			['{', 'brace'],
			['id', 'propertyName'],
			['int', 'typeName'],
			['[', 'squareBracket'],
			['pk', 'attributeName'],
			['not', 'attributeName'],
			['null', 'attributeName'],
			[']', 'squareBracket'],
			['name', 'propertyName'],
			['varchar', 'typeName'],
			['40', 'number'],
			['[', 'squareBracket'],
			['default', 'attributeName'],
			["'x'", 'string'],
			['note', 'attributeName'],
			["'n'", 'string'],
			[']', 'squareBracket'],
			['}', 'brace'],
		]);
	});

	test('comments, long texts, expressions and colours are told apart', () => {
		expect(
			named(
				"// one\n/* two\nlines */\nRef: a.id > b.a [delete: cascade, color: #ff0000]\nNote n {\n'''\nlong\n'''\n}\nTable t {\n  x int [default: `now()`]\n}",
			),
		).toStrictEqual([
			['// one', 'comment'],
			['/* two', 'comment'],
			['lines */', 'comment'],
			['Ref', 'keyword'],
			['a', 'variableName.definition'],
			['id', 'variableName.definition'],
			['>', 'operator'],
			['b', 'variableName.definition'],
			['a', 'variableName.definition'],
			['[', 'squareBracket'],
			['delete', 'attributeName'],
			['cascade', 'atom'],
			['color', 'attributeName'],
			['#ff0000', 'atom'],
			[']', 'squareBracket'],
			['Note', 'keyword'],
			['n', 'variableName.definition'],
			['{', 'brace'],
			["'''", 'string'],
			['long', 'string'],
			["'''", 'string'],
			['}', 'brace'],
			['Table', 'keyword'],
			['t', 'variableName.definition'],
			['{', 'brace'],
			['x', 'propertyName'],
			['int', 'typeName'],
			['[', 'squareBracket'],
			['default', 'attributeName'],
			['`now()`', 'string.special'],
			[']', 'squareBracket'],
			['}', 'brace'],
		]);
	});
});
