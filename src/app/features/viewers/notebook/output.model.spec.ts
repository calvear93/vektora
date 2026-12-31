import { describe, expect, test } from 'vitest';
import { readAnsi } from './ansi.model.ts';
import { foldText, readOutput } from './output.model.ts';

const data = (bundle: Record<string, string[] | string>) =>
	readOutput({ data: bundle, metadata: {}, output_type: 'display_data' });

describe('what a cell gave', () => {
	test('a figure is its picture, not its name', () => {
		expect(
			data({ 'image/png': 'AA\nBB', 'text/plain': '<Figure>' }),
		).toStrictEqual({ kind: 'image', src: 'data:image/png;base64,AABB' });
	});

	test('a table is its HTML', () => {
		expect(
			data({ 'text/html': ['<table>', '<td>1</td>'], 'text/plain': '1' }),
		).toStrictEqual({ html: '<table><td>1</td>', kind: 'html' });
	});

	test.each([
		[{ 'application/vnd.plotly.v1+json': '{}', 'text/plain': 'Figure()' }],
		[
			{
				'text/html': '<div id="a"></div><script>draw(1 < 2)</script>',
				'text/plain': 'Figure()',
			},
		],
	])('what draws itself with a program is said, and not run', (bundle) => {
		expect(data(bundle)).toStrictEqual({
			kind: 'scripted',
			text: 'Figure()',
		});
	});

	test('a formula, a note and an object are what they are', () => {
		expect(data({ 'text/latex': '$$x$$', 'text/plain': 'x' }).kind).toBe(
			'latex',
		);
		expect(data({ 'text/markdown': '**x**' }).kind).toBe('markdown');
		expect(
			readOutput({
				data: { 'application/json': { a: 1 } },
				output_type: 'display_data',
			}),
		).toStrictEqual({ kind: 'text', text: '{\n  "a": 1\n}' });
	});

	test('an error is its trace, or its name when it has none', () => {
		expect(
			readOutput({
				ename: 'KeyError',
				evalue: "'a'",
				output_type: 'error',
				traceback: [],
			}),
		).toStrictEqual({ kind: 'text', text: "KeyError: 'a'", tone: 'error' });
	});

	test('a long text is folded, and says how much is left', () => {
		const { hidden, text } = foldText('line\n'.repeat(1000));

		expect([hidden, text.split('\n').length]).toStrictEqual([800, 200]);
		expect(foldText('short\n').hidden).toBe(0);
	});
});

describe('what a program writes for a terminal', () => {
	test('is text in pieces of one look', () => {
		expect(
			readAnsi(
				'\u001B[1;31mError\u001B[0m: \u001B[38;5;208mx\u001B[48;2;1;2;3my\u001B]0;title\u0007',
			),
		).toStrictEqual([
			{ style: { color: 1, isBold: true }, text: 'Error' },
			{ style: {}, text: ': ' },
			{ style: { color: '#ff8700' }, text: 'x' },
			{ style: { background: '#010203', color: '#ff8700' }, text: 'y' },
		]);
	});

	test('a bar that advances is as it was left', () => {
		expect(readAnsi('10%\r50%\r100%\r\ndone\r')).toStrictEqual([
			{ style: {}, text: '100%\ndone' },
		]);
	});
});
