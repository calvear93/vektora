import { describe, expect, test } from 'vitest';
import {
	findOptions,
	indentOf,
	isOfPattern,
	optionsOf,
	readEditorConfig,
} from './format.options.ts';

/** The files of a test, by their path. */
const disk = (files: Record<string, string>) => ({
	list: (folder: string) =>
		Promise.resolve(
			Object.keys(files).flatMap((path) =>
				path.slice(0, path.lastIndexOf('/')) === folder
					? [path.slice(folder.length + 1)]
					: [],
			),
		),
	read: (path: string) =>
		path in files
			? Promise.resolve(files[path])
			: Promise.reject(new Error(path)),
});

describe('patterns', () => {
	test.each([
		['*.ts', 'src/a.ts', true],
		['*.ts', 'src/a.tsx', false],
		['*.{js,ts}', 'a.ts', true],
		['src/*.ts', 'src/a.ts', true],
		['src/*.ts', 'src/b/a.ts', false],
		['src/**/*.ts', 'src/b/a.ts', true],
		['src/**/*.ts', 'src/a.ts', true],
		['[ab].ts', 'a.ts', true],
		['[!ab].ts', 'a.ts', false],
		['*', '.env', true],
		['a.b', 'aXb', false],
		['{a', '{a', false],
		['[a', '[a', true],
	])('%s and %s', (pattern, path, expected) => {
		expect(isOfPattern(pattern, path)).toBe(expected);
	});
});

describe('what a configuration says', () => {
	test('only how the text looks is taken', () => {
		expect(
			optionsOf(
				{
					parser: 'x',
					plugins: ['./evil.js'],
					printWidth: 100,
					semi: 'no',
					tabWidth: -1,
					trailingComma: 'none',
					useTabs: true,
				},
				'a.ts',
			),
		).toStrictEqual({
			printWidth: 100,
			trailingComma: 'none',
			useTabs: true,
		});
	});

	test('what it says of some files is of them alone', () => {
		const values = {
			semi: true,
			overrides: [
				{
					excludeFiles: 'src/b.ts',
					files: ['*.ts'],
					options: { semi: false },
				},
			],
		};

		expect(optionsOf(values, 'src/a.ts').semi).toBe(false);
		expect(optionsOf(values, 'src/b.ts').semi).toBe(true);
		expect(optionsOf(values, 'src/a.js').semi).toBe(true);
	});

	test('an .editorconfig, by its sections', () => {
		expect(
			readEditorConfig(
				'root = true\n[*]\nindent_style = tab\nindent_size = 4 # four\n[*.md]\nmax_line_length = off\nindent_style = space\n',
				'a.md',
			),
		).toStrictEqual({
			isRoot: true,
			options: { tabWidth: 4, useTabs: false },
		});
	});
});

describe('the options of a file', () => {
	test('with nothing around, it stays indented as it is', async () => {
		expect(
			await findOptions('/a/b.ts', 'if (x) {\n  y();\n}', disk({})),
		).toStrictEqual({
			options: { tabWidth: 2, useTabs: false },
			skipped: undefined,
		});
		expect(indentOf('a\n\tb')).toStrictEqual({ useTabs: true });
		expect(indentOf('a')).toStrictEqual({});
	});

	test('the closest configuration counts, over the .editorconfig', async () => {
		const { options } = await findOptions(
			'/p/src/a.ts',
			'\tx',
			disk({
				'/p/.editorconfig':
					'[*]\nindent_size = 8\nindent_style = space',
				'/p/.prettierrc': '{ "semi": true, "singleQuote": true }',
				'/p/src/.prettierrc.yaml':
					'# ours\nsemi: false # never\ntabWidth: 3\noverrides:\n  - files: x\n    options:\n      semi: true\n',
			}),
		);

		expect(options).toStrictEqual({
			semi: false,
			tabWidth: 3,
			useTabs: false,
		});
	});

	test('the one of package.json too', async () => {
		const { options } = await findOptions(
			'/p/a.ts',
			'',
			disk({ '/p/package.json': '{ "prettier": { "semi": false } }' }),
		);

		expect(options).toStrictEqual({ semi: false });
	});

	test('one that is a program is told, not run', async () => {
		const { skipped } = await findOptions(
			'/p/src/a.ts',
			'',
			disk({
				'/.prettierrc': '{ "semi": false }',
				'/p/prettier.config.mjs': 'throw 1',
			}),
		);

		expect(skipped).toBe('prettier.config.mjs');
	});
});
