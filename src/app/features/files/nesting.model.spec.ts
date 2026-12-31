import { describe, expect, test } from 'vitest';
import {
	excludedBy,
	holderOf,
	nestOf,
	USUAL_PATTERNS,
} from './nesting.model.ts';

const file = (name: string) => ({
	kind: 'file' as const,
	name,
	path: `/app/${name}`,
});
const folder = (name: string) => ({
	kind: 'dir' as const,
	name,
	path: `/app/${name}`,
});

const names = (nested: Map<string, { name: string }[]>) =>
	Object.fromEntries(
		[...nested].map(([path, under]) => [
			path.slice(5),
			under.map(({ name }) => name),
		]),
	);

describe('nestOf', () => {
	test('puts under a file the ones its pattern asks for', () => {
		const nested = nestOf(
			[
				folder('Button'),
				file('Button.tsx'),
				file('Button.spec.tsx'),
				file('Button.module.css'),
				file('Other.module.css'),
				file('package.json'),
				file('bun.lock'),
				file('.npmrc'),
				file('README.md'),
			],
			USUAL_PATTERNS,
		);

		expect(names(nested)).toStrictEqual({
			'Button.tsx': ['Button.spec.tsx', 'Button.module.css'],
			'package.json': ['bun.lock', '.npmrc'],
		});
	});

	test('a file is under one other, and one that is under has none', () => {
		const nested = nestOf(
			[file('a.ts'), file('a.js'), file('a.js.map'), file('a.d.ts')],
			USUAL_PATTERNS,
		);

		// `a.js` could hold `a.js.map`, but it is under `a.ts` already
		expect(names(nested)).toStrictEqual({
			'a.ts': ['a.js', 'a.js.map', 'a.d.ts'],
		});
	});

	test('reads the patterns of a project: the names it gives, and a `*` of its own', () => {
		const nested = nestOf(
			[
				file('Dockerfile'),
				file('docker-compose.yml'),
				file('.dockerignore'),
				file('App.vue'),
				file('App.test.js'),
				file('main.ts'),
			],
			{
				'*.vue': '${basename}.*.js',
				Dockerfile: 'docker-compose*.yml, .dockerignore',
			},
		);

		expect(names(nested)).toStrictEqual({
			'App.vue': ['App.test.js'],
			Dockerfile: ['docker-compose.yml', '.dockerignore'],
		});
	});

	test('with no pattern, or one file, nothing is nested', () => {
		expect(nestOf([file('a.ts'), file('a.spec.ts')], {}).size).toBe(0);
		expect(nestOf([file('a.ts')], USUAL_PATTERNS).size).toBe(0);
	});
});

test('a file that is under another says which', () => {
	const main = file('a.ts');
	const spec = file('a.spec.ts');
	const children = { '/app': [main, spec], '/other': [] };

	expect(holderOf(children, spec.path, USUAL_PATTERNS)).toBe(main.path);
	expect(holderOf(children, main.path, USUAL_PATTERNS)).toBeUndefined();
	expect(holderOf(children, '/gone', USUAL_PATTERNS)).toBeUndefined();
	// nothing nests
	expect(holderOf(children, spec.path, undefined)).toBeUndefined();
});

describe('excludedBy', () => {
	const isOut = excludedBy(
		['**/.git', '**/*.pyc', 'dist', 'src/gen/**', '**/{tmp,cache}'],
		'C:\\work\\app',
	);

	test('leaves out what a pattern names, and what is inside of it', () => {
		expect(isOut('C:/work/app/.git')).toBe(true);
		expect(isOut('C:/work/app/pkg/.git/config')).toBe(true);
		expect(isOut('C:/work/app/a/b/c.pyc')).toBe(true);
		expect(isOut('C:/work/app/dist/main.js')).toBe(true);
		expect(isOut('C:/work/app/src/gen/x.ts')).toBe(true);
		expect(isOut('C:/work/app/deep/cache')).toBe(true);
	});

	test('a pattern is counted from the folder of the project', () => {
		// `dist` is the one at the root, not any folder of that name
		expect(isOut('C:/work/app/pkg/dist')).toBe(false);
		expect(isOut('C:/work/app/src/main.ts')).toBe(false);
		expect(isOut('C:/work/other/.git')).toBe(false);
		expect(excludedBy([], 'C:/work/app')('C:/work/app/.git')).toBe(false);
	});
});

test('a pattern of VS Code with braces leaves out what it says, and never fails', () => {
	const isOut = (pattern: string, path: string) =>
		excludedBy([pattern], 'C:/p')(`C:/p/${path}`);

	expect(isOut('**/{*.js,*.map}', 'a/b.map')).toBe(true);
	expect(isOut('**/{*.js,*.map}', 'a/b.ts')).toBe(false);
	expect(isOut('{**/dist,**/out}', 'a/out/x')).toBe(true);
	expect(isOut('**/{a,b{1,2}}.txt', 'x/b2.txt')).toBe(true);
	expect(isOut('**/{open', 'x/{open')).toBe(true);
	expect(isOut('a}b(', 'a}b(')).toBe(true);
});

test('a folder with thousands of files is nested at once', () => {
	const files = Array.from({ length: 6000 }, (_, at) => file(`f${at}.ts`));
	const from = performance.now();

	expect(
		nestOf([...files, file('F7.spec.ts')], USUAL_PATTERNS).get(
			'/app/f7.ts',
		),
	).toHaveLength(1);
	// it was some seconds when each file was looked for in all the others
	expect(performance.now() - from).toBeLessThan(1000);
});
