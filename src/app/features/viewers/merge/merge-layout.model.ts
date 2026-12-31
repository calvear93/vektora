import { pairRows } from '../../diff-engine/diff.model.ts';
import {
	linesIn,
	type Merge,
	type Part,
	type Region,
	type RegionKind,
} from '../../diff-engine/merge.model.ts';
import { diffLetters } from '../../diff-engine/words.model.ts';
import { type Fold, type Letters } from '../diff/diff-layout.model.ts';
import { partOf, type Result } from './merge-result.model.ts';

/** What a line of a merge is: taken by itself, to be decided, or decided. */
export type MergeKind = 'auto' | 'conflict' | 'settled';

/** Room before a line: over a conflict, for what is said of it, or for lines of others. */
export interface Room {
	at: number;
	kind: 'gap' | 'head';
	lines: number;
}

export interface MergeDress {
	folds: Fold[];
	kinds: Map<number, MergeKind>;
	letters: Letters[];
	rooms: Room[];
}

/** Where a region that is not the same in all is drawn, in lines from the top. */
export interface RegionPlace {
	head: number;
	index: number;
	kind: MergeKind;
	/** How many lines each text has of it. */
	ours: number;
	result: number;
	theirs: number;
	/** Where its lines start, under what is said of it. */
	top: number;
}

export interface MergeLayout {
	height: number;
	ours: MergeDress;
	places: RegionPlace[];
	result: MergeDress;
	theirs: MergeDress;
}

export interface MergeLayoutOptions {
	/** How tall what stands for folded lines is, in lines. */
	foldLines: number;
	hasFolds: boolean;
	/** Whether the texts of the sides are beside the result. */
	hasSides: boolean;
	/** How many lines are left over a conflict for what is said of it. */
	headOf: (index: number) => number;
	isOpen: (id: number) => boolean;
}

/** How many lines around a change stay in sight, and how many are worth folding. */
const AROUND = 3;
const LEAST = 5;

const emptyDress = (): MergeDress => ({
	folds: [],
	kinds: new Map(),
	letters: [],
	rooms: [],
});

const sizeOf = ({ from, to }: Part) => to - from;

const kindOf = (kind: RegionKind, isDecided: boolean): MergeKind =>
	kind === 'conflict' ? (isDecided ? 'settled' : 'conflict') : 'auto';

/** The letters of a side that are not in what it is compared with. */
const lettersOf = (
	from: readonly string[],
	to: readonly string[],
	at: number,
): Letters[] =>
	pairRows(from, to, {
		fromA: 0,
		fromB: 0,
		toA: from.length,
		toB: to.length,
	}).flatMap(({ a, b }) =>
		a === undefined || b === undefined
			? []
			: diffLetters(from[a], to[b]).flatMap(({ fromB, toB }) =>
					toB > fromB ? [{ from: fromB, line: at + b, to: toB }] : [],
				),
	);

/** The letters each side changed in the regions they did; they are always the same. */
export const mergeLetters = (merge: Merge) => {
	const ours: Letters[] = [];
	const theirs: Letters[] = [];

	for (const region of merge.regions) {
		if (region.kind === 'same' || region.kind === 'both') continue;

		const mine = linesIn(merge.ours, region.ours);
		const other = linesIn(merge.theirs, region.theirs);
		const base = linesIn(merge.base, region.base);
		// with nothing they come from, each is told by the other
		const hasBase = base.length > 0;

		if (region.kind !== 'theirs')
			ours.push(
				...lettersOf(hasBase ? base : other, mine, region.ours.from),
			);
		if (region.kind !== 'ours')
			theirs.push(
				...lettersOf(hasBase ? base : mine, other, region.theirs.from),
			);
	}

	return { ours, theirs };
};

/** The lines of a region that are put away: the same ones in the three texts. */
const foldOf = (
	{ kind }: Region,
	index: number,
	last: number,
	size: number,
): Part | null => {
	const from = index === 0 ? 0 : AROUND;
	const to = size - (index === last ? 0 : AROUND);

	return kind === 'same' && to - from >= LEAST ? { from, to } : null;
};

/**
 * Lays out the three texts of a merge, each region starting at the same height in all of
 * them.
 *
 * @param merge - the texts
 * @param result - what is known of the result
 * @param count - how many lines the result has
 * @param options - what is folded, and what goes over each conflict
 *
 * @returns what is drawn over each text, and where each region is
 */
export const layoutMerge = (
	merge: Merge,
	result: Result,
	count: number,
	{ foldLines, hasFolds, hasSides, headOf, isOpen }: MergeLayoutOptions,
): MergeLayout => {
	const letters = mergeLetters(merge);
	const layout: MergeLayout = {
		height: 0,
		ours: { ...emptyDress(), letters: letters.ours },
		places: [],
		result: emptyDress(),
		theirs: { ...emptyDress(), letters: letters.theirs },
	};
	let top = 0;

	for (const [index, region] of merge.regions.entries()) {
		const parts = {
			ours: region.ours,
			result: partOf(result, count, index),
			theirs: region.theirs,
		};
		const sizes = {
			ours: hasSides ? sizeOf(parts.ours) : 0,
			result: sizeOf(parts.result),
			theirs: hasSides ? sizeOf(parts.theirs) : 0,
		};
		const height = Math.max(sizes.ours, sizes.result, sizes.theirs);
		const isSame = region.kind === 'same' || region.kind === 'both';
		const kind = kindOf(region.kind, result.decided.has(index));
		const head = region.kind === 'conflict' ? headOf(index) : 0;
		const isEven =
			!hasSides ||
			(sizes.ours === sizes.result && sizes.theirs === sizes.result);
		const fold =
			hasFolds && isEven && !isOpen(index)
				? foldOf(region, index, merge.regions.length - 1, sizes.result)
				: null;

		for (const side of ['ours', 'result', 'theirs'] as const) {
			const dress = layout[side];
			const { from, to } = parts[side];

			if (head > 0)
				dress.rooms.push({ at: from, kind: 'head', lines: head });
			if (height > sizes[side])
				dress.rooms.push({
					at: to,
					kind: 'gap',
					lines: height - sizes[side],
				});
			if (fold)
				dress.folds.push({
					from: from + fold.from,
					id: index,
					to: from + fold.to,
				});
			// a side that did not change it has nothing to say of it
			if (
				!isSame &&
				(side === 'result' || kind !== 'auto' || region.kind === side)
			)
				for (let line = from; line < to; line++)
					dress.kinds.set(line, kind);
		}

		top += head;
		if (!isSame) layout.places.push({ head, index, kind, top, ...sizes });
		top += height - (fold ? sizeOf(fold) - foldLines : 0);
	}
	layout.height = top;

	return layout;
};
