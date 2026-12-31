import { type Span } from './sequence.model.ts';

/*
 * Lines that were only added, or only removed, may often be said to start a line
 * earlier or later: between two functions, the brace that closes one is the same as the
 * other's. They are moved to where a person would put them, by the rule git has for it:
 * how deep the lines at each end are, and whether there is an empty one.
 */

/** How far a part is moved, for one that repeats itself for long. */
const FARTHEST = 100;

/** How many lines around are looked at. */
const AROUND = 20;

const TAB = 8;

/** How deep a line is set in; -1 for an empty one. */
const indentOf = (line: string | undefined) => {
	if (line === undefined) return -1;

	let depth = 0;

	for (const letter of line)
		if (letter === ' ') depth++;
		else if (letter === '\t') depth += TAB - (depth % TAB);
		else return depth;

	return -1;
};

/** How deep the nearest line that is not empty is, and how many are on the way. */
const nearest = (lines: readonly string[], at: number, step: -1 | 1) => {
	for (let empty = 0; empty <= AROUND; empty++) {
		const line = lines[at + step * empty];

		if (line === undefined) return { depth: -1, empty };

		const depth = indentOf(line);

		if (depth !== -1) return { depth, empty };
	}

	return { depth: 0, empty: AROUND };
};

/** How bad a place is to part the lines at: how deep it is, and what stands against. */
const scoreAt = (lines: readonly string[], at: number) => {
	const own = indentOf(lines[at]);
	const before = nearest(lines, at - 1, -1);
	const after = nearest(lines, at + 1, 1);
	const isEnd = at >= lines.length;
	const emptyAfter = own === -1 && !isEnd ? 1 + after.empty : 0;
	const empty = before.empty + emptyAfter;
	const depth = own === -1 ? after.depth : own;
	const isParted = empty > 0;
	let penalty = 0;

	if (before.depth === -1 && before.empty === 0) penalty += 1;
	if (isEnd) penalty += 21;
	penalty += -30 * empty + 6 * emptyAfter;

	if (depth !== -1 && before.depth !== -1) {
		if (depth > before.depth) penalty += isParted ? 10 : -4;
		else if (depth < before.depth)
			penalty +=
				after.depth !== -1 && after.depth > depth
					? isParted
						? 17
						: 24
					: isParted
						? 17
						: 23;
	}

	return { depth, penalty };
};

/**
 * Moves what was only added, or only removed, to where it reads best.
 *
 * @param spans - what differs, in order
 * @param a - the lines of the first text, each as a number
 * @param b - those of the second
 * @param textA - the first text
 * @param textB - the second
 *
 * @returns what differs, moved
 */
export const slide = (
	spans: readonly Span[],
	a: Int32Array,
	b: Int32Array,
	textA: readonly string[],
	textB: readonly string[],
): Span[] => {
	const moved: Span[] = [];

	for (const [index, span] of spans.entries()) {
		const isAdded = span.fromA === span.toA;
		const isRemoved = span.fromB === span.toB;
		const before = moved.at(-1);
		const after = spans.at(index + 1);

		if (isAdded === isRemoved || index + 1 > spans.length) {
			moved.push(span);
			continue;
		}

		const [ids, lines, from, to] = isAdded
			? [b, textB, span.fromB, span.toB]
			: [a, textA, span.fromA, span.toA];
		// a line is left between this part and the ones beside it, or they would be one
		const first = before ? (isAdded ? before.toB : before.toA) + 1 : 0;
		const last = after
			? (isAdded ? after.fromB : after.fromA) - 1
			: ids.length;
		let up = 0;
		let down = 0;

		while (
			up < FARTHEST &&
			from - up - 1 >= first &&
			ids[from - up - 1] === ids[to - up - 1]
		)
			up++;
		while (
			down < FARTHEST &&
			to + down < last &&
			ids[from + down] === ids[to + down]
		)
			down++;

		let best = 0;
		let bestScore: { depth: number; penalty: number } | undefined;

		if (up + down > 0)
			for (let shift = -up; shift <= down; shift++) {
				const one = scoreAt(lines, from + shift);
				const other = scoreAt(lines, to + shift);
				const score = {
					depth: one.depth + other.depth,
					penalty: one.penalty + other.penalty,
				};
				const isBetter =
					!bestScore ||
					60 * Math.sign(score.depth - bestScore.depth) +
						(score.penalty - bestScore.penalty) <=
						0;

				if (isBetter) {
					best = shift;
					bestScore = score;
				}
			}

		moved.push({
			fromA: span.fromA + best,
			fromB: span.fromB + best,
			toA: span.toA + best,
			toB: span.toB + best,
		});
	}

	return moved;
};

/**
 * Moves what was only added, or only removed, as far down as it goes. Two texts that
 * are put together are compared this way, as git does: what could be said to touch the
 * other side's change does touch it, and is asked about.
 *
 * @param spans - what differs, in order
 * @param a - the lines of the first text, each as a number
 * @param b - those of the second
 *
 * @returns what differs, moved
 */
export const slideDown = (
	spans: readonly Span[],
	a: Int32Array,
	b: Int32Array,
): Span[] => {
	const moved: Span[] = [];

	for (const span of spans.toReversed()) {
		const isAdded = span.fromA === span.toA;
		const isRemoved = span.fromB === span.toB;
		const after = moved.at(-1);
		const [ids, from, to] = isAdded
			? [b, span.fromB, span.toB]
			: [a, span.fromA, span.toA];
		const last = after ? (isAdded ? after.fromB : after.fromA) : ids.length;
		let down = 0;

		if (isAdded !== isRemoved)
			while (to + down < last && ids[from + down] === ids[to + down])
				down++;

		const next = {
			fromA: span.fromA + down,
			fromB: span.fromB + down,
			toA: span.toA + down,
			toB: span.toB + down,
		};

		// it reached the one after: they are one
		if (after?.fromA === next.toA && after.fromB === next.toB) {
			after.fromA = next.fromA;
			after.fromB = next.fromB;
		} else moved.push(next);
	}

	return moved.toReversed();
};
