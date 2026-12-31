import { highlightTree, tagHighlighter, tags } from '@lezer/highlight';
import { describe, expect, test } from 'vitest';
import { byFile, byName, LANGUAGES } from './languages.table.ts';

/** What tells that a grammar saw something: any tag at all. */
const anything = tagHighlighter(
	Object.values(tags)
		.filter((tag) => typeof tag !== 'function')
		.map((tag) => ({ class: 'x', tag })),
);

/** A bit of code most languages see something in: a comment, a string, a number. */
const SAMPLES = [
	'// a\n# b\n; c\n-- d\n% e\n" f\n! g\n',
	'if (x == 12) { return "text"; }\n',
	"let name = 'text' + 3.5\n",
	'<a href="b">text</a>\n<!-- c -->\n',
	'@@ -1,2 +1,2 @@\n-old\n+new\n',
	'* title\nclass Thing extends Other\n[section]\nkey = value\n',
	'IDENTIFICATION DIVISION.\nPROGRAM-ID. HELLO.\n',
	'.TH man 1\n.SH NAME\n',
	':- begin(x). 10 dup + . \\ c\n',
	'++++[>+<-]\n',
];

describe('the table of languages', () => {
	test('no extension, file or name is of two languages', () => {
		for (const keysOf of [
			({ extensions }: (typeof LANGUAGES)[number]) => extensions,
			({ files = [] }: (typeof LANGUAGES)[number]) => files,
			({ aliases = [], id }: (typeof LANGUAGES)[number]) => [
				id,
				...aliases,
			],
		]) {
			const all = LANGUAGES.flatMap((language) => [...keysOf(language)]);

			expect(all.length - new Set(all).size).toBe(0);
		}
	});

	test.each(LANGUAGES.map(({ id, load }) => [id, load] as const))(
		'%s is brought and colours something',
		async (_id, load) => {
			const { language } = await load();
			let count = 0;

			for (const sample of SAMPLES)
				highlightTree(language.parser.parse(sample), anything, () => {
					count += 1;
				});

			expect(count).toBeGreaterThan(0);
		},
	);

	test('a log that was put aside is still a log', () => {
		expect(byFile('app.log', 'log')?.id).toBe('log');
		expect(byFile('app.log.1', '1')?.id).toBe('log');
		expect(byFile('app.log.2026-12-25', '2026-12-25')?.id).toBe('log');
		expect(byFile('catalog.1', '1')).toBeUndefined();
	});

	test('a file is known by its whole name, or by how it starts', () => {
		const of = (name: string) =>
			byFile(name.toLowerCase(), name.split('.').at(-1)!.toLowerCase())
				?.id;

		expect(of('Dockerfile')).toBe('dockerfile');
		expect(of('Dockerfile.dev')).toBe('dockerfile');
		expect(of('CMakeLists.txt')).toBe('cmake');
		expect(of('Jenkinsfile')).toBe('groovy');
		expect(of('Makefile')).toBe('makefile');
		expect(of('.env.local')).toBe('ini');
		expect(of('.gitignore')).toBe('ini');
		expect(of('Clinic.Visit.cls')).toBe('objectscript');
		expect(of('notes.txt')).toBeUndefined();
	});

	test('a block of Markdown names it as people do', () => {
		expect(byName('C#')?.id).toBe('csharp');
		expect(byName('objectscript')?.id).toBe('objectscript');
		expect(byName('docker')?.id).toBe('dockerfile');
		expect(byName('ps1')?.id).toBe('powershell');
		expect(byName('Visual Basic')?.id).toBe('vb');
		expect(byName('mermaid')?.id).toBe('mermaid');
	});
});
