import { describe, expect, test } from 'vitest';
import { changeAt, lineChanges, stagedWith } from './change-gutter.model.ts';

const BASE = 'one\ntwo\nthree\nfour\n';

describe('lineChanges', () => {
	test('a text that is as it was staged has none', () => {
		expect(lineChanges(BASE, BASE)).toEqual([]);
		// the editor keeps `\n` whatever the file ends its lines with
		expect(lineChanges('one\r\ntwo\r\n', 'one\ntwo\n')).toEqual([]);
	});

	test('tells the lines that are new, the ones that changed and where some went', () => {
		const changes = lineChanges(
			BASE,
			'one\nTWO\nthree\nextra\nmore\nfour\n',
		);

		expect(changes).toEqual([
			{ at: 1, before: ['two'], from: 2, kind: 'changed', size: 1 },
			{ at: 3, before: [], from: 4, kind: 'added', size: 2 },
		]);
		expect(lineChanges(BASE, 'one\nfour\n')).toEqual([
			{
				at: 1,
				before: ['two', 'three'],
				from: 1,
				kind: 'removed',
				size: 0,
			},
		]);
		// taken from the top: there is no line before them
		expect(lineChanges(BASE, 'two\nthree\nfour\n')).toEqual([
			{ at: 0, before: ['one'], from: 0, kind: 'removed', size: 0 },
		]);
	});

	test('all of a new file is new', () => {
		expect(lineChanges('', 'a\nb')).toEqual([
			{ at: 0, before: [], from: 1, kind: 'added', size: 2 },
		]);
	});
});

describe('stagedWith', () => {
	test('one change is staged and the others stay to be', () => {
		const text = 'one\nTWO\nthree\nfour\nfive\nsix\n';
		const [first, second] = lineChanges(BASE, text);
		const staged = stagedWith(BASE, text, second);

		expect(staged).toBe('one\ntwo\nthree\nfour\nfive\nsix\n');
		// what is left is the other one, where it was
		expect(lineChanges(staged, text)).toEqual([first]);
		expect(stagedWith(staged, text, first)).toBe(text);
	});

	test('lines taken away, a new file and the ends of line of the repository', () => {
		const [removed] = lineChanges(BASE, 'two\nthree\nfour\n');

		expect(stagedWith(BASE, 'two\nthree\nfour\n', removed)).toBe(
			'two\nthree\nfour\n',
		);
		expect(stagedWith('', 'a\nb', lineChanges('', 'a\nb')[0])).toBe('a\nb');

		const [changed] = lineChanges('a\r\nb\r\n', 'a\nB\n');

		expect(stagedWith('a\r\nb\r\n', 'a\nB\n', changed)).toBe('a\r\nB\r\n');
	});
});

describe('changeAt', () => {
	const changes = lineChanges(BASE, 'two\nTHREE\nfour\nfive\nsix\n');

	test('finds the change a line is in', () => {
		// `one` went from before the first line, which is where it is marked
		expect(changes.map(({ kind }) => kind)).toEqual([
			'removed',
			'changed',
			'added',
		]);
		expect(changeAt(changes, 1)).toBe(0);
		expect(changeAt(changes, 2)).toBe(1);
		expect(changeAt(changes, 3)).toBe(-1);
		expect(changeAt(changes, 4)).toBe(2);
		expect(changeAt(changes, 5)).toBe(2);
		expect(changeAt(changes, 6)).toBe(-1);
	});
});
