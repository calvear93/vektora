import {
	type Choice,
	linesFor,
	linesIn,
	type Merge,
	type Region,
} from '../../diff-engine/merge.model.ts';

/*
 * The result of a merge while it is made: its lines, where each part of them starts, and
 * what was decided for each conflict.
 */

/** How a conflict was settled. */
export type Decision = Choice | 'claude' | 'easy' | 'manual';

export interface Result {
	/** What was decided, by the place of the conflict among the regions. */
	decided: ReadonlyMap<number, Decision>;
	/** The line each region starts at, from 0. */
	starts: readonly number[];
}

/** What a region leaves in the result before anything is decided. */
export const linesAtFirst = (merge: Merge, region: Region) =>
	region.kind === 'conflict'
		? linesIn(merge.base, region.base)
		: linesFor(merge, region, region.kind === 'theirs' ? 'theirs' : 'ours');

/** Where each region starts, for how many lines each has. */
const startsOf = (parts: readonly (readonly string[])[]) => {
	const starts: number[] = [];
	let at = 0;

	for (const part of parts) {
		starts.push(at);
		at += part.length;
	}

	return starts;
};

/**
 * The result with nothing decided: what only one side changed is in it already, and each
 * conflict is as it was before both.
 *
 * @param merge - the texts
 *
 * @returns its lines, and what is known of them
 */
export const firstResult = (merge: Merge) => {
	const parts = merge.regions.map((region) => linesAtFirst(merge, region));

	return {
		lines: parts.flat(),
		result: { decided: new Map(), starts: startsOf(parts) } as Result,
	};
};

/** The lines of a region in the result: from here to there. */
export const partOf = (
	{ starts }: Pick<Result, 'starts'>,
	count: number,
	index: number,
) => ({ from: starts[index], to: starts[index + 1] ?? count });

/** What is decided for a conflict; nothing decided, when it is opened again. */
export interface Settling {
	how: Decision | null;
	index: number;
	lines: readonly string[];
}

/**
 * Puts what was decided in the result.
 *
 * @param lines - the lines of the result
 * @param result - what is known of them
 * @param settlings - what is decided
 *
 * @returns the new lines, and what is known of them
 */
export const settle = (
	lines: readonly string[],
	result: Result,
	settlings: readonly Settling[],
) => {
	const decided = new Map(result.decided);
	const parts = result.starts.map((_, index) => {
		const settling = settlings.find((one) => one.index === index);
		const { from, to } = partOf(result, lines.length, index);

		if (!settling) return lines.slice(from, to);
		if (settling.how) decided.set(index, settling.how);
		else decided.delete(index);

		return settling.lines;
	});

	return {
		lines: parts.flat(),
		result: { decided, starts: startsOf(parts) } as Result,
	};
};

/** The region a line of the result is in; the last one that starts there. */
export const regionAt = ({ starts }: Pick<Result, 'starts'>, line: number) =>
	starts.findLastIndex((start) => start <= line);
