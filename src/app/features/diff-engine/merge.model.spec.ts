import { describe, expect, test } from 'vitest';
import {
	hasMarks,
	linesFor,
	mergedText,
	mergeTexts,
	settleEasy,
} from './merge.model.ts';

const kinds = (base: string | null, ours: string, theirs: string) =>
	mergeTexts(base, ours, theirs).regions.map(({ kind }) => kind);

const easy = (base: string, ours: string, theirs: string) => {
	const merge = mergeTexts(base, ours, theirs);
	const region = merge.regions.find(({ kind }) => kind === 'conflict')!;

	return settleEasy(merge, region);
};

describe('putting two texts together', () => {
	test('what only one side changed is taken, from each', () => {
		const merge = mergeTexts(
			'a\nb\nc\nd\ne\n',
			'A\nb\nc\nd\ne\n',
			'a\nb\nc\nd\nE\nf\n',
		);

		expect(merge.regions.map(({ kind }) => kind)).toStrictEqual([
			'ours',
			'same',
			'theirs',
			'same',
		]);
		expect(mergedText(merge, () => [])).toBe('A\nb\nc\nd\nE\nf\n');
	});

	test('the same change on both sides is no conflict', () => {
		expect(kinds('a\nb\nc', 'a\nB\nc', 'a\nB\nc')).toStrictEqual([
			'same',
			'both',
			'same',
		]);
	});

	test('what both changed is, and so is what touches', () => {
		expect(kinds('a\nb\nc', 'a\n1\nc', 'a\n2\nc')).toContain('conflict');
		expect(kinds('a\nb\nc\nd', 'a\n1\nc\nd', 'a\nb\n2\nd')).toContain(
			'conflict',
		);
		expect(
			kinds('a\nb\nc\nd\ne', 'a\n1\nc\nd\ne', 'a\nb\nc\n2\ne'),
		).not.toContain('conflict');
	});

	test('the lines both have at the ends of a conflict are out of it', () => {
		const merge = mergeTexts('a\nz', 'a\nx\n1\ny\nz', 'a\nx\n2\ny\nz');
		const conflict = merge.regions.find(({ kind }) => kind === 'conflict')!;

		expect(linesFor(merge, conflict, 'ours')).toStrictEqual(['1']);
		expect(linesFor(merge, conflict, 'theirsOurs')).toStrictEqual([
			'2',
			'1',
		]);
		expect(linesFor(merge, conflict, 'base')).toStrictEqual([]);
		expect(mergedText(merge, () => ['1', '2'])).toBe('a\nx\n1\n2\ny\nz');
	});

	test('with nothing they came from, all that differs is to be decided', () => {
		expect(kinds(null, 'a\nb', 'a\nc')).toStrictEqual(['both', 'conflict']);
		expect(kinds(null, 'a\nb', 'a\nb')).toStrictEqual(['both']);
	});

	test('the result keeps the line breaks of our side', () => {
		const merge = mergeTexts(
			'a\nb\nc\nd\n',
			'a\r\nb\r\nc\r\nd\r\n',
			'a\nb\nc\nD\n',
		);

		expect(mergedText(merge, () => [])).toBe('a\r\nb\r\nc\r\nD\r\n');
	});
});

describe('the conflicts nobody has to decide', () => {
	test('a side that only changed spaces gives way', () => {
		expect(easy('if (a) b;', 'if (a)  b;', 'if (c) b;')).toStrictEqual({
			lines: ['if (c) b;'],
			why: 'spaces',
		});
		expect(easy('a b', 'a  c', 'a c')).toStrictEqual({
			lines: ['a  c'],
			why: 'spaces',
		});
	});

	test('different words of a line are taken from each side', () => {
		expect(
			easy(
				'const user = find(id, null);',
				'const user = await find(id, null);',
				'const user = find(id, options);',
			),
		).toStrictEqual({
			lines: ['const user = await find(id, options);'],
			why: 'words',
		});
	});

	test('the same word on both sides, or lines that came, are for the person', () => {
		expect(easy('a = 1', 'a = 2', 'a = 3')).toBeNull();
		expect(easy('a = 1', 'a = 1\nb', 'a = 3')).toBeNull();
	});
});

test('the marks of a conflict are found', () => {
	expect(hasMarks('<<<<<<< HEAD\na\n=======\nb\n>>>>>>> other\n')).toBe(true);
	expect(hasMarks('Title\n=======\ntext')).toBe(false);
});
