import { describe, expect, test } from 'vitest';
import { mergeTexts } from '../../diff-engine/merge.model.ts';
import { layoutMerge, type MergeDress } from './merge-layout.model.ts';
import { firstResult, partOf, regionAt, settle } from './merge-result.model.ts';

const rest = Array.from({ length: 20 }, (_, at) => `line ${at}`);
const merge = mergeTexts(
	['one', 'two', ...rest, 'end'].join('\n'),
	['ONE', 'two', ...rest, 'our end', 'more'].join('\n'),
	['one', 'two', 'new', ...rest, 'their end'].join('\n'),
);
const conflict = merge.regions.findIndex(({ kind }) => kind === 'conflict');
const options = {
	foldLines: 1,
	hasFolds: true,
	hasSides: true,
	headOf: () => 2,
	isOpen: () => false,
};

/** How tall a text is drawn: its lines, the room between them, and its folds. */
const height = (lines: number, { folds, rooms }: MergeDress) =>
	lines +
	rooms.reduce((sum, room) => sum + room.lines, 0) -
	folds.reduce((sum, { from, to }) => sum + to - from - 1, 0);

describe('the result of a merge', () => {
	test('it starts with what one side changed, and a conflict as it was', () => {
		const { lines, result } = firstResult(merge);

		expect(lines).toStrictEqual(['ONE', 'two', 'new', ...rest, 'end']);
		expect(partOf(result, lines.length, conflict)).toStrictEqual({
			from: 23,
			to: 24,
		});
		expect(regionAt(result, 23)).toBe(conflict);
	});

	test('what is decided takes its place, and can be opened again', () => {
		const first = firstResult(merge);
		const next = settle(first.lines, first.result, [
			{ how: 'oursTheirs', index: conflict, lines: ['a', 'b', 'c'] },
		]);

		expect(next.lines.slice(-4)).toStrictEqual(['line 19', 'a', 'b', 'c']);
		expect([...next.result.decided]).toStrictEqual([
			[conflict, 'oursTheirs'],
		]);

		const back = settle(next.lines, next.result, [
			{ how: null, index: conflict, lines: ['end'] },
		]);

		expect(back).toStrictEqual(first);
	});
});

describe('laying out the three texts', () => {
	test('all are as tall, whatever each has', () => {
		const { lines, result } = firstResult(merge);
		const layout = layoutMerge(merge, result, lines.length, options);

		expect(height(merge.ours.texts.length, layout.ours)).toBe(
			layout.height,
		);
		expect(height(lines.length, layout.result)).toBe(layout.height);
		expect(height(merge.theirs.texts.length, layout.theirs)).toBe(
			layout.height,
		);
		expect(layout.places.map(({ kind }) => kind)).toStrictEqual([
			'auto',
			'auto',
			'conflict',
		]);
		expect(layout.result.folds).toHaveLength(1);
	});

	test('a side says only what it changed', () => {
		const { lines, result } = firstResult(merge);
		const { ours, theirs } = layoutMerge(
			merge,
			result,
			lines.length,
			options,
		);

		expect([...ours.kinds.keys()]).toStrictEqual([0, 22, 23]);
		expect([...theirs.kinds.keys()]).toStrictEqual([2, 23]);
	});
});
