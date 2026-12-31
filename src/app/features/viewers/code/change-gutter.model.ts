import { diffText, pairRows } from '../../diff-engine/diff.model.ts';
import { cutLines } from '../../diff-engine/lines.model.ts';
import { diffLetters } from '../../diff-engine/words.model.ts';
import { type Letters } from '../diff/diff-layout.model.ts';

/**
 * A part of a file that is not as its repository has it: lines that are new, lines that
 * say something else, or the place where lines were taken away.
 */
export interface LineChange {
	/** How many lines the repository has before it. */
	at: number;
	/** The lines it took the place of, as they were: none for lines that are new. */
	before: string[];
	/** The first of its lines now, from 1; for lines taken away, the one they were after. */
	from: number;
	kind: 'added' | 'changed' | 'removed';
	/** How many lines it is now: none for lines that were taken away. */
	size: number;
}

/** A file longer than this is not compared at every key. */
export const COMPARED_LINES = 20_000;

const lineCount = (text: string) => {
	let count = 1;

	for (
		let at = text.indexOf('\n');
		at !== -1;
		at = text.indexOf('\n', at + 1)
	)
		count += 1;

	return count;
};

/**
 * Whether a text is too long for its changes to be told at every key.
 *
 * @param base - the text it is compared with
 * @param text - the text
 *
 * @returns whether it is
 */
export const isTooLong = (base: string, text: string) =>
	lineCount(text) > COMPARED_LINES || lineCount(base) > COMPARED_LINES;

/** How many lines came, are another now, and went. */
export interface ChangeTotals {
	added: number;
	changed: number;
	removed: number;
}

/**
 * How much a text changed. Of lines that took the place of others, as many as there were
 * changed, and the rest came or went.
 *
 * @param changes - its changes
 *
 * @returns the lines of each kind
 */
export const totalsOf = (changes: readonly LineChange[]): ChangeTotals => {
	const totals = { added: 0, changed: 0, removed: 0 };

	for (const { before, size } of changes) {
		const same = Math.min(before.length, size);

		totals.changed += same;
		totals.added += size - same;
		totals.removed += before.length - same;
	}

	return totals;
};

/**
 * The letters that are another in lines that changed, before and now.
 *
 * @param before - the lines as they were
 * @param now - the lines as they are
 *
 * @returns the letters of each, by the place of their line among these
 */
export const lettersOf = (
	before: readonly string[],
	now: readonly string[],
) => {
	const letters: { before: Letters[]; now: Letters[] } = {
		before: [],
		now: [],
	};

	if (before.length === 0 || now.length === 0) return letters;

	const span = { fromA: 0, fromB: 0, toA: before.length, toB: now.length };

	for (const { a, b } of pairRows(before, now, span)) {
		if (a === undefined || b === undefined) continue;

		for (const { fromA, fromB, toA, toB } of diffLetters(
			before[a],
			now[b],
		)) {
			if (toA > fromA)
				letters.before.push({ from: fromA, line: a, to: toA });
			if (toB > fromB)
				letters.now.push({ from: fromB, line: b, to: toB });
		}
	}

	return letters;
};

/**
 * What changed in a text since it was staged, part by part, as an editor marks it
 * beside its lines.
 *
 * @param base - the text as the repository has it; its lines may end in `\r\n`
 * @param text - the text of the editor, whose lines end in `\n`
 *
 * @returns the parts that changed, in order; none for a text too long to compare
 */
export const lineChanges = (base: string, text: string): LineChange[] => {
	const before = base.replaceAll('\r\n', '\n');

	if (before === text) return [];
	// all of a new file is new
	if (before === '')
		return [
			{
				at: 0,
				before: [],
				from: 1,
				kind: 'added',
				size: lineCount(text),
			},
		];
	if (isTooLong(before, text)) return [];

	const { a, blocks } = diffText(before, text);

	return blocks.map(({ fromA, fromB, toA, toB }) => ({
		at: fromA,
		before: a.texts.slice(fromA, toA),
		// lines that are gone are marked between the one before them and the next
		from: toB === fromB ? fromB : fromB + 1,
		kind: toA === fromA ? 'added' : toB === fromB ? 'removed' : 'changed',
		size: toB - fromB,
	}));
};

/**
 * What the repository has of a text once one of its changes is staged, and the others
 * are not.
 *
 * @param base - the text as the repository has it
 * @param text - the text of the editor, whose lines end in `\n`
 * @param change - the change that is staged
 *
 * @returns the text to stage, with the ends of line the repository had
 */
export const stagedWith = (base: string, text: string, change: LineChange) => {
	// a file that is new is staged whole
	if (base === '') return text;

	const lines = cutLines(base.replaceAll('\r\n', '\n')).texts;
	const start = Math.max(change.from - 1, 0);
	const now =
		change.size === 0
			? []
			: text.split('\n').slice(start, start + change.size);

	return [
		...lines.slice(0, change.at),
		...now,
		...lines.slice(change.at + change.before.length),
	].join(base.includes('\r\n') ? '\r\n' : '\n');
};

/**
 * The change a line is in.
 *
 * @param changes - the changes of the text
 * @param line - a line, from 1
 *
 * @returns its place among them; -1 for a line that did not change
 */
export const changeAt = (changes: readonly LineChange[], line: number) =>
	changes.findIndex(({ from, kind, size }) =>
		kind === 'removed'
			? line === Math.max(from, 1)
			: line >= from && line < from + size,
	);
