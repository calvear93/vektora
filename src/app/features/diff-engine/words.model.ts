import { diffWords, type Span } from './sequence.model.ts';

/** A word, a run of spaces, or a sign: what a change inside a line is told in. */
const WORD = /[\p{L}\p{N}$_]+|\s+|[^\s\p{L}\p{N}$_]/gu;

/** A run of characters of a line that differs, in one line and in the other. */
export type LetterSpan = Span;

/** Two lines with less in common than this were not one line that changed. */
export const ALIKE = 0.5;

/** The words of a line. */
const cut = (line: string) => line.match(WORD) ?? [];

/** The words of a line that say something: neither spaces nor signs. */
const telling = (words: readonly string[]) =>
	words.filter((word) => /[\p{L}\p{N}$_]/u.test(word));

/**
 * How much two lines have in common, by their words, whatever their order.
 *
 * @param one - a line
 * @param other - another
 *
 * @returns from 0, nothing, to 1, the same words
 */
export const likeness = (one: string, other: string) => {
	const [first, second] = [cut(one), cut(other)];
	// lines of signs alone are told by their signs
	const [a, b] =
		telling(first).length > 0 && telling(second).length > 0
			? [telling(first), telling(second)]
			: [
					first.filter((word) => word.trim()),
					second.filter((word) => word.trim()),
				];

	if (a.length + b.length === 0) return 1;

	const counts = new Map<string, number>();
	let shared = 0;

	for (const word of a) counts.set(word, (counts.get(word) ?? 0) + 1);
	for (const word of b) {
		const left = counts.get(word) ?? 0;

		if (left > 0) {
			shared++;
			counts.set(word, left - 1);
		}
	}

	return (2 * shared) / (a.length + b.length);
};

/** Where each word starts, and where the last one ends. */
const placesOf = (words: readonly string[]) => {
	const places = [0];

	for (const word of words) places.push(places.at(-1)! + word.length);

	return places;
};

/** Leaves out what two words have in common at their ends, when it is most of them. */
const narrow = (one: string, other: string, span: Span): Span => {
	const a = one.slice(span.fromA, span.toA);
	const b = other.slice(span.fromB, span.toB);
	const least = Math.min(a.length, b.length);
	let start = 0;
	let end = 0;

	while (start < least && a[start] === b[start]) start++;
	while (end < least - start && a.at(-1 - end) === b.at(-1 - end)) end++;

	// of the longer one: `users` inside of `listUsers` is another name, told whole
	return start + end >= (Math.max(a.length, b.length) * 2) / 3 &&
		!/\s/u.test(a + b)
		? {
				fromA: span.fromA + start,
				fromB: span.fromB + start,
				toA: span.toA - end,
				toB: span.toB - end,
			}
		: span;
};

/**
 * What differs inside a line that changed: by words, and by letters inside a word that
 * is mostly the same. What is left the same between two changes is taken as part of
 * them when it says nothing by itself.
 *
 * @param one - the line before
 * @param other - the line after
 *
 * @returns the runs that differ, in order
 */
export const diffLetters = (one: string, other: string): LetterSpan[] => {
	const [a, b] = [cut(one), cut(other)];
	const numbers = new Map<string, number>();
	const numbered = (words: readonly string[]) =>
		Int32Array.from(words, (word) => {
			const known = numbers.get(word) ?? numbers.size;

			numbers.set(word, known);

			return known;
		});
	const [placesA, placesB] = [placesOf(a), placesOf(b)];
	const joined: Span[] = [];

	for (const { fromA, fromB, toA, toB } of diffWords(
		numbered(a),
		numbered(b),
	)) {
		const last = joined.at(-1);
		const span = {
			fromA: placesA[fromA],
			fromB: placesB[fromB],
			toA: placesA[toA],
			toB: placesB[toB],
		};

		if (
			last &&
			span.fromA - last.toA <= 2 &&
			!/[\p{L}\p{N}]/u.test(one.slice(last.toA, span.fromA)) &&
			// two that were only added, with a sign between, are two
			last.toA > last.fromA &&
			span.toA > span.fromA
		) {
			last.toA = span.toA;
			last.toB = span.toB;
		} else joined.push(span);
	}

	return joined.map((span) => narrow(one, other, span));
};
