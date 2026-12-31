import { readFileSync } from 'node:fs';
import { highlightCode } from '@lezer/highlight';
import { describe, expect, test } from 'vitest';
import { SYNTAX_FALLBACK, SYNTAX_NAMES } from '../themes/theme.model.ts';
import { loadLanguage } from './language.model.ts';
import { partHighlighter, SYNTAX_PARTS } from './syntax.parts.ts';

/** The part each piece of a code is of, by its text: as it is seen the first time. */
const partsOf = async (id: string, code: string) => {
	const { language } = await loadLanguage(id);
	const parts: Record<string, string | undefined> = {};

	highlightCode(
		code,
		language.parser.parse(code),
		partHighlighter,
		(text, classes) => {
			if (classes) parts[text] ??= classes.replace('tok-', '');
		},
		() => undefined,
	);

	return parts;
};

describe('the parts of code', () => {
	test('each has its variable, and the ones a theme may leave out take another', () => {
		// named apart: a path written in `new URL` is taken as a file to bundle
		const file = 'syntax.module.css';
		const sheet = readFileSync(new URL(file, import.meta.url), 'utf8')
			.replaceAll(/\s+/gu, ' ')
			.replaceAll('( ', '(')
			.replaceAll(' )', ')');

		for (const [part] of SYNTAX_PARTS)
			expect(sheet).toContain(
				`--syntax-${part}: var(--app-syntax-${part},`,
			);
		for (const [part, from] of Object.entries(SYNTAX_FALLBACK))
			expect(sheet).toContain(
				`--syntax-${part}: var(--app-syntax-${part}, var(--syntax-${from}));`,
			);

		expect(SYNTAX_PARTS.map(([part]) => part).toSorted()).toStrictEqual(
			[...SYNTAX_NAMES, ...Object.keys(SYNTAX_FALLBACK)].toSorted(),
		);
	});

	test('TypeScript tells its properties, constants, operators and definitions', async () => {
		const parts = await partsOf(
			'typescript',
			[
				'@Injectable()',
				'export class Service {',
				'\tlimit = 10;',
				'\tfind(id: string) {',
				'\t\treturn /a+/.test(id) && this.limit > 0 ? true : null;',
				'\t}',
				'}',
				'function start() { return load(); }',
			].join('\n'),
		);

		expect(parts).toMatchObject({
			'&&': 'operator',
			'.': 'punctuation',
			'/a+/': 'regexp',
			'@': 'decorator',
			'10': 'number',
			class: 'keyword',
			find: 'definition',
			id: 'name',
			Injectable: 'decorator',
			limit: 'property',
			load: 'function',
			null: 'constant',
			Service: 'type',
			start: 'definition',
			string: 'type',
			test: 'function',
			true: 'constant',
			'{': 'punctuation',
		});
	});

	test('TSX tells its tags from its attributes', async () => {
		const parts = await partsOf(
			'tsx',
			'const a = <Panel title="x" open><b>hi</b></Panel>;',
		);

		expect(parts).toMatchObject({
			'"x"': 'string',
			'=': 'operator',
			b: 'tag',
			Panel: 'tag',
			title: 'attribute',
		});
	});

	test.each([
		[
			'python',
			'@app.route("/")\ndef visits(day):\n\treturn None if day.closed else True\n',
			{
				'@': 'decorator',
				app: 'decorator',
				closed: 'property',
				None: 'constant',
				True: 'constant',
				visits: 'definition',
			},
		],
		[
			'rust',
			'#[derive(Debug)]\nfn main() { let a = point.x; run(a, true); }\n',
			{
				'#[derive(Debug)]': 'decorator',
				main: 'definition',
				run: 'function',
				true: 'constant',
				x: 'property',
			},
		],
		[
			'java',
			'@Override\npublic class Visit { boolean isOpen(String id) { return find(id) != null; } }\n',
			{
				'!=': 'operator',
				find: 'function',
				isOpen: 'definition',
				'@Override': 'decorator',
				null: 'constant',
				String: 'type',
				Visit: 'type',
			},
		],
		[
			'objectscript',
			'#define LIMIT 500\nfirst(ward) public {\n\tquit $$$LIMIT + $get(^Triage(ward)) + ..#MAX\n}\n',
			{
				$$$LIMIT: 'function',
				$get: 'function',
				'..#MAX': 'constant',
				'^Triage': 'variable',
				first: 'definition',
				LIMIT: 'definition',
				public: 'keyword',
			},
		],
		[
			'cpp',
			'#include <map>\nint Visit::count(int day) { return days.size() > 0 ? 1 : nullptr; }\n',
			{
				'#include': 'meta',
				count: 'definition',
				int: 'type',
				nullptr: 'constant',
				size: 'function',
			},
		],
		[
			'go',
			'func (v *Visit) Open(day string) bool { return v.days.Len() > 0 && true }\n',
			{
				days: 'property',
				Len: 'function',
				Open: 'definition',
				true: 'constant',
				Visit: 'type',
			},
		],
		[
			'scss',
			'$gap: 4px;\n.card { &:hover { margin: $gap; } }\n',
			{ $gap: 'variable', card: 'type', margin: 'property' },
		],
		[
			'less',
			'@gap: 4px;\n.card { margin: @gap; }\n',
			{ card: 'type', margin: 'property' },
		],
		[
			'json',
			'{ "open": true, "rooms": null, "n": 1 }',
			{ '"open"': 'property', '1': 'number', null: 'constant' },
		],
		[
			'yaml',
			'open: true\nrooms: ~\nname: "x"\n',
			{ '"x"': 'string', ':': 'punctuation', open: 'property' },
		],
		[
			'html',
			'<a href="b">c</a>',
			{ '"b"': 'string', a: 'tag', href: 'attribute' },
		],
	] as const)('%s has its parts', async (id, code, wanted) => {
		expect(await partsOf(id, code)).toMatchObject(wanted);
	});
});
