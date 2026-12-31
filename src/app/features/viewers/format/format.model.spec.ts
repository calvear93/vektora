import { describe, expect, test } from 'vitest';
import { canFormat, formatText } from './format.model.ts';

const nothing = {
	list: () => Promise.resolve([]),
	read: () => Promise.reject(new Error('there is none')),
};

const format = async (path: string, text: string) =>
	(await formatText(path, text, nothing)).text;

describe('formatting a document', () => {
	test.each([
		[
			'a.json',
			'{"a":{"b":[1,2],"c":[]},"n":12345678901234567890}',
			'{\n  "a": {\n    "b": [1, 2],\n    "c": []\n  },\n  "n": 12345678901234567890\n}\n',
		],
		['b.json', '{"a":1,\n"b":2}', '{\n  "a": 1,\n  "b": 2\n}\n'],
		['c.json', '[1,2]', '[1, 2]\n'],
		['a.jsonc', '{"a":1} // one', '{ "a": 1 } // one\n'],
		['a.js', 'let a=1', 'let a = 1;\n'],
		['a.jsx', 'let a=<b  c="d"/>', 'let a = <b c="d" />;\n'],
		['a.ts', 'let a:string="b"', 'let a: string = "b";\n'],
		['a.tsx', 'let a:B=<b/>', 'let a: B = <b />;\n'],
		['a.css', 'a{b:c}', 'a {\n  b: c;\n}\n'],
		[
			'a.scss',
			'$a:1;b{c{d:$a}}',
			'$a: 1;\nb {\n  c {\n    d: $a;\n  }\n}\n',
		],
		['a.html', '<p>a<b>c</b></p>', '<p>a<b>c</b></p>\n'],
		[
			'a.vue',
			'<script>let a=1</script>',
			'<script>\nlet a = 1;\n</script>\n',
		],
		['a.md', '*  a\n*  b', '- a\n- b\n'],
		['a.yaml', 'a:   1', 'a: 1\n'],
		['a.graphql', '{a{b}}', '{\n  a {\n    b\n  }\n}\n'],
		[
			'a.mac',
			'a ;\n\ti x {\n\ts y=1\n\t}',
			'a ;\n\ti x {\n\t\ts y=1\n\t}\n',
		],
	])('%s', async (path, text, expected) => {
		const once = await format(path, text);

		expect(once).toBe(expected);
		// formatted already, it stays
		expect(await format(path, once)).toBe(expected);
	});

	test('its line ends and its mark are kept', async () => {
		expect(await format('a.ts', '\uFEFFa\r\nb\r\n')).toBe(
			'\uFEFFa;\r\nb;\r\n',
		);
	});

	test.each([
		['a.ts', 'a;\nlet = = 1;'],
		['a.json', '{\n"a": }'],
	])('what is wrong in %s is told with its line', async (path, text) => {
		await expect(format(path, text)).rejects.toMatchObject({
			line: 2,
			name: 'FormatError',
		});
	});

	test('it knows what it can format', () => {
		expect(['a.cls', 'a.ts', 'a.json'].every(canFormat)).toBe(true);
		expect(
			['a.py', 'a.svelte', 'a.ipynb', 'a.txt', 'a'].some(canFormat),
		).toBe(false);
	});
});
