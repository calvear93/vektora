import { describe, expect, test } from 'vitest';
import { formatDbml } from './dbml.format.ts';

describe('formatDbml', () => {
	test('sets each line as far in as its braces say', () => {
		expect(
			formatDbml(
				"Table users {   \nid int [pk]\n      name varchar [note: 'a { brace']\nindexes {\n(id, name)\n}\n}\n\n\n\nRef: a.id > b.id   \n\n",
			),
		).toBe(
			"Table users {\n  id int [pk]\n  name varchar [note: 'a { brace']\n  indexes {\n    (id, name)\n  }\n}\n\nRef: a.id > b.id\n",
		);
	});

	test('leaves the inside of a long text and of a comment as written', () => {
		const text =
			"Table a {\n  id int\n  Note: '''\n      kept { as\n    it is\n  '''\n}\n/* a {\n   comment */\nTable b {\n  id int\n}\n";

		expect(formatDbml(text)).toBe(text);
	});

	test('leaves the code of a routine as written', () => {
		const text =
			'Procedure a {\n  body: ```sql\n    BEGIN {\n        x\n  ```\n}\nTable b {\n  id int\n}\n';

		expect(formatDbml(text)).toBe(text);
	});

	test('what is in order stays as it is', () => {
		const text = 'Enum state {\n  open\n  closed\n}\n';

		expect(formatDbml(`${text}\r\n`.replaceAll('\n  ', '\n'))).toBe(text);
		expect(formatDbml(text)).toBe(text);
	});
});
