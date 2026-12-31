import { describe, expect, test } from 'vitest';
import { pathsIn } from './paths.model.ts';

/** What a line names, each as `path` or `path#line`. */
const named = (text: string) =>
	pathsIn(text).map(({ line, path }) => (line ? `${path}#${line}` : path));

describe('pathsIn', () => {
	test.each([
		['src/a.ts:12:3 - error TS2339', ['src/a.ts#12']],
		['src/a.ts(12,3): error TS1005', ['src/a.ts#12']],
		[String.raw`C:\repo\src\a.ts:7`, [String.raw`C:\repo\src\a.ts#7`]],
		['   --> src/main.rs:4:9', ['src/main.rs#4']],
		['  File "/app/a b/run.py", line 33, in go', ['/app/a b/run.py#33']],
		['    at run (/app/dist/x.js:10:5)', ['/app/dist/x.js#10']],
		[" ❯ '../it/x.spec.ts:8' failed", ['../it/x.spec.ts#8']],
		['	modified:   package.json', ['package.json']],
		['--- a/src/x.ts', ['a/src/x.ts']],
		['Look at docs/guide.md.', ['docs/guide.md']],
		['app/(shop)/[id]/page.tsx:3', ['app/(shop)/[id]/page.tsx#3']],
		['~/.bashrc and .gitignore', ['~/.bashrc', '.gitignore']],
		['COPY Dockerfile', ['Dockerfile']],
		['▎ src/año.ts:2', ['src/año.ts#2']],
	])('%s', (text, wanted) => {
		expect(named(text)).toEqual(wanted);
	});

	test.each([
		'see https://example.com/a/b.html:80 now',
		String.raw`\\server\share\a.txt and //server/share/a.txt`,
		'at 10:32:11, version 2.1.0, 50% done',
		'and/or'.replace('/', ' or '),
		'--- ... /// ===',
	])('names nothing: %s', (text) => {
		expect(named(text)).toEqual([]);
	});

	test('where it is takes its line in, and leaves the quotes and the dot out', () => {
		const at = (text: string) =>
			pathsIn(text).map(({ from, to }) => text.slice(from, to));

		expect(at('in src/a.ts:12:3: no')).toEqual(['src/a.ts:12:3']);
		expect(at('see "my file.txt".')).toEqual(['my file.txt']);
		expect(at('see a/b.md...')).toEqual(['a/b.md']);
	});

	test('a file on one line is not looked through for ever', () => {
		const start = performance.now();

		pathsIn(`${'a/'.repeat(200_000)}(((((${'[a'.repeat(50_000)}`);
		expect(performance.now() - start).toBeLessThan(300);
	});
});
