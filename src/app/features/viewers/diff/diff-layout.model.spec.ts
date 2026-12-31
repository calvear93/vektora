import { expect, test } from 'vitest';
import { diffText } from '../../diff-engine/diff.model.ts';
import {
	type Dress,
	rowsIn,
	splitLayout,
	unifiedLayout,
} from './diff-layout.model.ts';

const none = { hasFolds: false, isOpen: () => false };
const folded = { hasFolds: true, isOpen: () => false };

/** How many rows a text takes: its lines, the room between them, and one for each fold. */
const height = (lines: number, { folds, gaps }: Dress) =>
	lines +
	gaps.reduce((sum, gap) => sum + gap.lines, 0) -
	folds.reduce((sum, { from, to }) => sum + to - from - 1, 0);

test('side by side, both texts are as tall, and each line is across from its own', () => {
	const diff = diffText(
		'one\ntwo = 1\nthree\nfour',
		'// new\none\ntwo = 2\nfour\nfive',
	);
	const { a, b } = splitLayout(diff, none);

	expect(a.gaps).toStrictEqual([
		{ at: 0, lines: 1 },
		{ at: 4, lines: 1 },
	]);
	expect(b.gaps).toStrictEqual([{ at: 3, lines: 1 }]);
	expect(height(4, a)).toBe(height(5, b));
	expect([...a.kinds]).toStrictEqual([
		[1, 'changed'],
		[2, 'removed'],
	]);
	expect(b.letters).toStrictEqual([{ from: 6, line: 2, to: 7 }]);
});

test('what is the same is folded, but for what is around a change', () => {
	const lines = Array.from({ length: 40 }, (_, at) => `line ${at}`);
	const after = lines.with(20, 'changed 20');
	const diff = diffText(lines.join('\n'), after.join('\n'));
	const { a, b } = splitLayout(diff, folded);

	expect(a.folds).toStrictEqual([
		{ from: 0, id: 0, to: 17 },
		{ from: 24, id: 24, to: 40 },
	]);
	expect(b.folds).toStrictEqual(a.folds);
	expect(
		splitLayout(diff, { hasFolds: true, isOpen: (id) => id === 0 }).a.folds,
	).toHaveLength(1);
});

test('as one text, what went is before what came', () => {
	const { b, gone } = unifiedLayout(diffText('a\nb\nc', 'a\nx\nc'), none);

	expect(gone).toStrictEqual([{ at: 1, from: 1, to: 2 }]);
	expect([...b.kinds]).toStrictEqual([[1, 'added']]);
});

test('the lines the person chose bring the ones across from them', () => {
	const diff = diffText(
		'const a = 1;\nconst b = 2;',
		'const a = 10;\nconst b = 20;\nconst c = 30;',
	);
	const count = (from: number, to: number) =>
		[...rowsIn(diff, 'b', from, to).values()].map((rows) => [...rows]);

	expect(count(1, 1)).toStrictEqual([[{ a: 1, b: 1 }]]);
	expect(count(0, 2)[0]).toHaveLength(3);
	expect(rowsIn(diffText('a\nb', 'a\nc'), 'b', 0, 0).size).toBe(0);
});

const gone = { foldsRemoved: true, hasFolds: false, isOpen: () => false };

test('lines with nothing in their place are folded, and the texts stay as tall', () => {
	const diff = diffText('one\nx\ny\nz\ntwo\nalone\nend', 'one\ntwo\nend');
	const closed = splitLayout(diff, gone);
	const opened = splitLayout(diff, { ...gone, isOpen: (id) => id === 1 });

	// one line alone takes less room than its bar
	expect(closed.a.folds).toStrictEqual([
		{ from: 1, id: 1, kind: 'removed', to: 4 },
	]);
	expect(closed.b.gaps).toStrictEqual([
		{ at: 1, lines: 1.25 },
		{ at: 2, lines: 1 },
	]);
	expect(opened.a.folds).toStrictEqual([]);
	expect(opened.a.bars).toStrictEqual([{ at: 1, id: 1, lines: 3 }]);
	expect(opened.b.gaps[0]).toStrictEqual({ at: 1, lines: 4.25 });
	expect(unifiedLayout(diff, gone).gone).toStrictEqual([
		{ at: 1, from: 1, isAway: true, to: 4 },
		{ at: 2, from: 5, to: 6 },
	]);
});

test('lines that are another now, moved, or with a note, stay in sight', () => {
	const changed = diffText('a = 1\nb = 1\nend', 'a = 2\nb = 2\nend');
	const removed = diffText('one\nx\ny\ntwo', 'one\ntwo');

	expect(splitLayout(changed, gone).a.folds).toStrictEqual([]);
	expect(splitLayout(removed, { ...gone, noted: [2] }).a.folds).toStrictEqual(
		[],
	);
	expect(splitLayout(removed, none).a.folds).toStrictEqual([]);
});
