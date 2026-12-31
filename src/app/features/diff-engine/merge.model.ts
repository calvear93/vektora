import {
	cutLines,
	joinLines,
	lineKeys,
	type Lines,
	usualEnd,
} from './lines.model.ts';
import { diffLines, diffWords, type Span } from './sequence.model.ts';
import { slideDown } from './slide.model.ts';

/*
 * Two texts that come from the same one, put together: what only one of them changed is
 * taken, and what both did in the same place is left for the person. What touches is a
 * conflict too, as it is for git.
 */

/** Some lines of a text, from here to there. */
export interface Part {
	from: number;
	to: number;
}

/** What happened to a part: nothing, one side changed it, both the same, or a conflict. */
export type RegionKind = 'both' | 'conflict' | 'ours' | 'same' | 'theirs';

export interface Region {
	base: Part;
	kind: RegionKind;
	ours: Part;
	theirs: Part;
}

export interface Merge {
	base: Lines;
	ours: Lines;
	regions: Region[];
	theirs: Lines;
}

/** What may be taken for a conflict; `base` leaves out what both did. */
export type Choice = 'base' | 'ours' | 'oursTheirs' | 'theirs' | 'theirsOurs';

/** Gives each word or line a number, the same to the same ones. */
const numberer = () => {
	const numbers = new Map<string, number>();

	return {
		of: (texts: readonly string[]) =>
			Int32Array.from(texts, (text) => {
				const known = numbers.get(text) ?? numbers.size;

				numbers.set(text, known);

				return known;
			}),
		size: () => numbers.size,
	};
};

/**
 * Puts together what each side changed of the base.
 *
 * @param mine - what our side changed
 * @param other - what the other side did
 * @param sizes - how long each of the three is
 * @param isSame - whether a part of ours and one of theirs say the same
 *
 * @returns the regions, from the start to the end
 */
const weave = (
	mine: readonly Span[],
	other: readonly Span[],
	sizes: Readonly<Record<'base' | 'ours' | 'theirs', number>>,
	isSame: (ours: Part, theirs: Part) => boolean,
) => {
	const regions: Region[] = [];
	const at = { base: 0, ours: 0, theirs: 0 };
	let [i, j] = [0, 0];
	const push = (
		kind: RegionKind,
		base: number,
		ours: number,
		theirs: number,
	) => {
		if (base > at.base || ours > at.ours || theirs > at.theirs)
			regions.push({
				base: { from: at.base, to: base },
				kind,
				ours: { from: at.ours, to: ours },
				theirs: { from: at.theirs, to: theirs },
			});
		Object.assign(at, { base, ours, theirs });
	};

	while (i < mine.length || j < other.length) {
		const from = Math.min(
			mine[i]?.fromA ?? Infinity,
			other[j]?.fromA ?? Infinity,
		);
		const quiet = from - at.base;
		const [firstI, firstJ] = [i, j];
		let to = from;

		push('same', from, at.ours + quiet, at.theirs + quiet);
		// all that overlaps or touches is one
		for (let isGrowing = true; isGrowing;) {
			isGrowing = false;
			if (i < mine.length && mine[i].fromA <= to) {
				to = Math.max(to, mine[i++].toA);
				isGrowing = true;
			}
			if (j < other.length && other[j].fromA <= to) {
				to = Math.max(to, other[j++].toA);
				isGrowing = true;
			}
		}

		const grown = (spans: readonly Span[], first: number, last: number) =>
			spans
				.slice(first, last)
				.reduce(
					(sum, { fromA, fromB, toA, toB }) =>
						sum + (toB - fromB) - (toA - fromA),
					to - from,
				);
		const ours = at.ours + grown(mine, firstI, i);
		const theirs = at.theirs + grown(other, firstJ, j);
		const kind =
			i === firstI
				? 'theirs'
				: j === firstJ
					? 'ours'
					: isSame(
								{ from: at.ours, to: ours },
								{ from: at.theirs, to: theirs },
						  )
						? 'both'
						: 'conflict';

		push(kind, to, ours, theirs);
	}
	push('same', sizes.base, sizes.ours, sizes.theirs);

	return regions;
};

/** Leaves out of a conflict the lines both sides have at its start and at its end. */
const trimmed = (
	{ base, kind, ours, theirs }: Region,
	isSame: (ours: number, theirs: number) => boolean,
): Region[] => {
	const size = Math.min(ours.to - ours.from, theirs.to - theirs.from);
	let start = 0;
	let end = 0;

	if (kind !== 'conflict') return [{ base, kind, ours, theirs }];

	while (start < size && isSame(ours.from + start, theirs.from + start))
		start++;
	while (end < size - start && isSame(ours.to - 1 - end, theirs.to - 1 - end))
		end++;

	const both = (from: number, to: number, side: 'from' | 'to'): Region => ({
		base: { from: base[side], to: base[side] },
		kind: 'both',
		ours: { from: ours.from + from, to: ours.from + to },
		theirs: {
			from:
				theirs[side] +
				(side === 'from' ? from : from - (ours.to - ours.from)),
			to:
				theirs[side] +
				(side === 'from' ? to : to - (ours.to - ours.from)),
		},
	});
	const length = ours.to - ours.from;

	return [
		...(start > 0 ? [both(0, start, 'from')] : []),
		{
			base,
			kind,
			ours: { from: ours.from + start, to: ours.to - end },
			theirs: { from: theirs.from + start, to: theirs.to - end },
		},
		...(end > 0 ? [both(length - end, length, 'to')] : []),
	];
};

/**
 * Puts two texts that come from the same one together.
 *
 * @param baseText - the text both come from; nothing when both added it
 * @param oursText - the text of our side
 * @param theirsText - the text of the other
 *
 * @returns the three texts, and what happened to each part
 */
export const mergeTexts = (
	baseText: string | null,
	oursText: string,
	theirsText: string,
): Merge => {
	const [ours, theirs] = [cutLines(oursText), cutLines(theirsText)];
	const numbers = numberer();
	const [b, c] = [ours, theirs].map(({ texts }) =>
		numbers.of(lineKeys(texts)),
	);

	if (baseText === null) {
		// nothing says who changed what: all that is not the same is to be decided
		const regions: Region[] = [];
		const at = { ours: 0, theirs: 0 };
		const push = (kind: RegionKind, one: number, other: number) => {
			if (one > at.ours || other > at.theirs)
				regions.push({
					base: { from: 0, to: 0 },
					kind,
					ours: { from: at.ours, to: one },
					theirs: { from: at.theirs, to: other },
				});
			Object.assign(at, { ours: one, theirs: other });
		};

		for (const { fromA, fromB, toA, toB } of diffLines(
			b,
			c,
			numbers.size(),
		)) {
			push('both', fromA, fromB);
			push('conflict', toA, toB);
		}
		push('both', b.length, c.length);

		return { base: { ends: [], texts: [] }, ours, regions, theirs };
	}

	const base = cutLines(baseText);
	const a = numbers.of(lineKeys(base.texts));
	const size = numbers.size();
	const isSame = (one: Part, other: Part) =>
		one.to - one.from === other.to - other.from &&
		b
			.subarray(one.from, one.to)
			.every((line, at) => line === c[other.from + at]);

	return {
		base,
		ours,
		theirs,
		regions: weave(
			slideDown(diffLines(a, b, size), a, b),
			slideDown(diffLines(a, c, size), a, c),
			{ base: a.length, ours: b.length, theirs: c.length },
			isSame,
		).flatMap((region) =>
			trimmed(region, (one, other) => b[one] === c[other]),
		),
	};
};

/** The lines a part has in a text. */
export const linesIn = ({ texts }: Lines, { from, to }: Part) =>
	texts.slice(from, to);

/**
 * The lines a choice leaves for a part.
 *
 * @param merge - the texts
 * @param region - the part
 * @param choice - what is taken
 *
 * @returns the lines
 */
export const linesFor = (merge: Merge, region: Region, choice: Choice) => {
	const ours = linesIn(merge.ours, region.ours);
	const theirs = linesIn(merge.theirs, region.theirs);

	return {
		base: () => linesIn(merge.base, region.base),
		ours: () => ours,
		oursTheirs: () => [...ours, ...theirs],
		theirs: () => theirs,
		theirsOurs: () => [...theirs, ...ours],
	}[choice]();
};

/** Why a conflict could be settled with nobody deciding. */
export type EasyReason = 'spaces' | 'words';

const WORDS = /[\p{L}\p{N}$_]+|\s+|[^\s\p{L}\p{N}$_]/gu;

const squeezed = (lines: readonly string[]) =>
	lines.map((line) => line.replaceAll(/\s+/gu, '')).join('\n');

/**
 * Settles a conflict that is one only for its place: a side that only changed spaces
 * gives way to the other, and different words of the same lines are taken from each.
 *
 * @param merge - the texts
 * @param region - the conflict
 *
 * @returns the lines, and why they are right; nothing when it is for the person
 */
export const settleEasy = (
	merge: Merge,
	region: Region,
): { lines: string[]; why: EasyReason } | null => {
	const base = linesIn(merge.base, region.base);
	const ours = linesIn(merge.ours, region.ours);
	const theirs = linesIn(merge.theirs, region.theirs);
	const [said, mine, other] = [base, ours, theirs].map(squeezed);

	if (region.kind !== 'conflict' || base.length === 0) return null;
	if (mine === other || other === said) return { lines: ours, why: 'spaces' };
	if (mine === said) return { lines: theirs, why: 'spaces' };
	// a line that came or went is more than words
	if (ours.length !== base.length || theirs.length !== base.length)
		return null;

	const numbers = numberer();
	const [a, b, c] = [base, ours, theirs].map(
		(lines) => lines.join('\n').match(WORDS) ?? [],
	);
	const [one, two, three] = [a, b, c].map((words) => numbers.of(words));
	const regions = weave(
		diffWords(one, two),
		diffWords(one, three),
		{ base: a.length, ours: b.length, theirs: c.length },
		(left, right) =>
			b.slice(left.from, left.to).join('') ===
			c.slice(right.from, right.to).join(''),
	);

	if (regions.some(({ kind }) => kind === 'conflict')) return null;

	return {
		why: 'words',
		lines: regions
			.map(({ kind, ours: left, theirs: right }) =>
				(kind === 'theirs'
					? c.slice(right.from, right.to)
					: b.slice(left.from, left.to)
				).join(''),
			)
			.join('')
			.split('\n'),
	};
};

/**
 * The text two sides make, with what was decided for each conflict.
 *
 * @param merge - the texts
 * @param decided - the lines of a conflict, by its place among the regions
 *
 * @returns the text, its lines parted as ours are
 */
export const mergedText = (
	merge: Merge,
	decided: (region: Region, index: number) => readonly string[],
) => {
	const usual = usualEnd(merge.ours) ?? usualEnd(merge.theirs);

	return joinLines(
		merge.regions.flatMap((region, index) =>
			(region.kind === 'conflict'
				? decided(region, index)
				: linesFor(
						merge,
						region,
						region.kind === 'theirs' ? 'theirs' : 'ours',
					)
			).map((text, at) => ({
				end:
					region.kind === 'same' || region.kind === 'ours'
						? merge.ours.ends[region.ours.from + at]
						: undefined,
				text,
			})),
		),
		usual,
	);
};

/** The marks git leaves in a file with a conflict, at the start of a line. */
const MARKS = /^(?:<{7}|\|{7}|={7}|>{7})(?: |$)/mu;

/**
 * Whether a text still has the marks of a conflict: at least one of each end.
 *
 * @param text - the text
 *
 * @returns whether it does
 */
export const hasMarks = (text: string) =>
	MARKS.test(text) && /^<{7} /mu.test(text) && /^>{7} /mu.test(text);
