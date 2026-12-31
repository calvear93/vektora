import { describe, expect, test } from 'vitest';
import {
	extensionOf,
	hasPage,
	languageOf,
	languageOfName,
	loadLanguage,
	viewOf,
} from './language.model.ts';

describe('how a file is shown', () => {
	test('Markdown is a page, a picture is a picture, the rest is code', () => {
		expect(viewOf('README.md')).toBe('markdown');
		expect(viewOf('C:\\docs\\Notes.MARKDOWN')).toBe('markdown');
		expect(viewOf('page.mdx')).toBe('markdown');
		expect(viewOf('/img/logo.PNG')).toBe('image');
		expect(viewOf('icon.svg')).toBe('image');
		expect(viewOf('src/main.rs')).toBe('code');
		expect(viewOf('Makefile')).toBe('code');
		expect(viewOf('db/schema.DBML')).toBe('dbml');
		expect(viewOf('db/schema.vdbml')).toBe('dbml');
		expect(viewOf('sale.bpmn')).toBe('bpmn');
		expect(viewOf('index.htm')).toBe('html');
		expect(viewOf('manual.pdf')).toBe('pdf');
		expect(viewOf('api/users.http')).toBe('http');
		expect(viewOf('data/Users.CSV')).toBe('csv');
		expect(viewOf('data/users.tsv')).toBe('csv');
		expect(hasPage(viewOf('calls.rest'))).toBe(true);
		expect(
			['markdown', 'csv', 'dbml', 'bpmn', 'html', 'pdf', 'code'].filter(
				(view) => hasPage(view as never),
			),
		).toStrictEqual(['markdown', 'csv', 'dbml', 'bpmn', 'html']);
	});

	test('the extension is what follows the last dot of the name', () => {
		expect(extensionOf('a.b/c.test.TS')).toBe('ts');
		expect(extensionOf('folder.d/file')).toBe('');
		expect(extensionOf('.gitignore')).toBe('');
	});
});

describe('the grammar of a file', () => {
	test.each([
		['a.ts', 'typescript'],
		['a.tsx', 'tsx'],
		['a.mjs', 'javascript'],
		['a.cjs', 'javascript'],
		['a.jsx', 'jsx'],
		['a.jsonc', 'json'],
		['a.md', 'markdown'],
		['a.htm', 'html'],
		['a.scss', 'scss'],
		['a.less', 'less'],
		['a.sass', 'sass'],
		['a.java', 'java'],
		['a.h', 'c'],
		['a.hpp', 'cpp'],
		['a.go', 'go'],
		['a.py', 'python'],
		['a.rs', 'rust'],
		['a.sql', 'sql'],
		['a.yml', 'yaml'],
		['a.svg', 'xml'],
		['a.zsh', 'shell'],
		['script.ps1', 'powershell'],
		['Cargo.toml', 'toml'],
		['src/Clinic.Visit.cls', 'objectscript'],
		['C:\\app\\Dockerfile', 'dockerfile'],
	])('%s is %s', (path, language) => {
		expect(languageOf(path)).toBe(language);
	});

	test('a file with no grammar is plain text', () => {
		expect(languageOf('notes.txt')).toBeUndefined();
		expect(languageOf('LICENSE')).toBeUndefined();
	});

	test('a block of code names its language by extension or by name', () => {
		expect(languageOfName('ts')).toBe('typescript');
		expect(languageOfName(' TypeScript ')).toBe('typescript');
		expect(languageOfName('bash')).toBe('shell');
		expect(languageOfName('python')).toBe('python');
		expect(languageOfName('mermaid')).toBe('mermaid');
	});

	test('a grammar is brought when it is asked for', async () => {
		const [typescript, shell] = await Promise.all([
			loadLanguage('typescript'),
			loadLanguage('shell'),
		]);

		expect(typescript.language.name).toBe('typescript');
		// a tree comes out of each: it can colour
		expect(shell.language.parser.parse('echo hi')).toHaveLength(7);
	});
});

describe('the language the person chose', () => {
	const choices = {
		extensions: { inc: 'php', txt: 'nothing-known' },
		files: { 'c:/notes/list.inc': 'plain' },
	};

	test('is told before the one of the name, for a file or for all that end as it', () => {
		expect(languageOf('a.inc')).toBe('objectscript');
		expect(languageOf('C:\\other\\A.INC', choices)).toBe('php');
		expect(languageOf('C:\\Notes\\list.inc', choices)).toBeUndefined();
	});

	test('one that is not known any more is passed over', () => {
		expect(languageOf('a.txt', choices)).toBeUndefined();
		expect(languageOf('constructor', choices)).toBeUndefined();
	});
});
