import { cutLines, lineKeys, type Lines, usualEnd } from './lines.model.ts';
import { diffLines, type Span } from './sequence.model.ts';
import { slide } from './slide.model.ts';
import { ALIKE, likeness } from './words.model.ts';

/** Which spaces are not a change: none, those at the end of a line, or any. */
export type Spaces = 'all' | 'none' | 'trailing';

export interface DiffOptions {
	/** Lines that are only spaces are not a change. */
	ignoreEmpty?: boolean;
	ignoreSpaces?: Spaces;
}

/**
 * A row of a comparison: a line that changed has both, one that was added or removed
 * has only its side. The numbers are of the lines, from 0.
 */
export interface Row {
	a?: number;
	b?: number;
}

/** A part that changed, with its lines put beside each other. */
export interface Block extends Span {
	rows: Row[];
	/** It differs, and was asked not to count: lines that are only spaces. */
	isQuiet?: boolean;
}

/** Lines that are somewhere else now, the same. */
export interface Moved {
	fromA: number;
	fromB: number;
	size: number;
}

export interface Diff {
	a: Lines;
	b: Lines;
	blocks: Block[];
	/** Whether all that changed is what parts the lines (`\n`, `\r\n`). */
	hasOnlyEnds: boolean;
	moved: Moved[];
}

/** A part larger than this is set out by the order of its lines, not by what they say. */
const PAIRED = 6000;

/** What was moved is told from this many lines, or from this many letters. */
const MOVED = { letters: 30, lines: 2 };

const LETTERS = /[^\p{L}\p{N}]+/gu;

/** What a line is compared by. */
const keyer = ({ ignoreSpaces = 'none' }: DiffOptions) =>
	({
		all: (line: string) => line.replaceAll(/\s+/gu, ''),
		none: (line: string) => line,
		trailing: (line: string) => line.trimEnd(),
	})[ignoreSpaces];

/**
 * Puts the lines of a part beside the ones they were, by how much they have in common,
 * keeping their order.
 *
 * @param a - the lines before
 * @param b - the lines after
 * @param span - the part
 *
 * @returns its rows
 */
export const pairRows = (
	a: readonly string[],
	b: readonly string[],
	{ fromA, fromB, toA, toB }: Span,
): Row[] => {
	const n = toA - fromA;
	const m = toB - fromB;
	const rows: Row[] = [];

	if (n === 0 || m === 0 || n * m > PAIRED) {
		// by their order: a long part that was written again has nothing to go by
		const paired = n * m > PAIRED ? Math.min(n, m) : 0;

		for (let at = 0; at < paired; at++)
			rows.push({ a: fromA + at, b: fromB + at });
		for (let at = fromA + paired; at < toA; at++) rows.push({ a: at });
		for (let at = fromB + paired; at < toB; at++) rows.push({ b: at });

		return rows;
	}

	const width = m + 1;
	const best = new Float32Array((n + 1) * width);
	const alike = new Float32Array(n * m);

	for (let i = n - 1; i >= 0; i--)
		for (let j = m - 1; j >= 0; j--) {
			const like = likeness(a[fromA + i], b[fromB + j]);
			// near its place it is worth a little more: of two alike, the one beside
			const worth =
				like >= ALIKE || (n === 1 && m === 1 && like >= 0.25)
					? like + 0.001 / (1 + Math.abs(i - j))
					: 0;

			alike[i * m + j] = worth;
			best[i * width + j] = Math.max(
				best[(i + 1) * width + j],
				best[i * width + j + 1],
				worth > 0 ? worth + best[(i + 1) * width + j + 1] : 0,
			);
		}

	let i = 0;
	let j = 0;
	const added: Row[] = [];
	const settle = () => rows.push(...added.splice(0));

	while (i < n || j < m) {
		const worth = i < n && j < m ? alike[i * m + j] : 0;

		if (
			worth > 0 &&
			best[i * width + j] ===
				Math.fround(worth + best[(i + 1) * width + j + 1])
		) {
			settle();
			rows.push({ a: fromA + i++, b: fromB + j++ });
		} else if (
			j < m &&
			(i === n || best[i * width + j] === best[i * width + j + 1])
		)
			// what was removed goes first, as it is read
			added.push({ b: fromB + j++ });
		else rows.push({ a: fromA + i++ });
	}
	settle();

	return rows;
};

/** What was taken from a place and put, the same, in another. */
const findMoved = (
	blocks: readonly Block[],
	a: readonly string[],
	b: readonly string[],
): Moved[] => {
	const key = (line: string) => line.trim();
	const removed = new Map<string, number[]>();
	const isGone = new Set<number>();

	for (const { rows } of blocks)
		for (const { a: at, b: other } of rows)
			if (at !== undefined && other === undefined) {
				isGone.add(at);
				const text = key(a[at]);
				const same = removed.get(text);

				if (same) same.push(at);
				else if (text) removed.set(text, [at]);
			}

	const isNew = new Set(
		blocks.flatMap(({ rows }) =>
			rows.flatMap((row) =>
				row.b !== undefined && row.a === undefined ? [row.b] : [],
			),
		),
	);
	const moved: Moved[] = [];
	const taken = new Set<number>();
	let told = -1;

	for (const at of [...isNew].toSorted((one, other) => one - other)) {
		if (at <= told) continue;

		let best: Moved | undefined;

		for (const from of (removed.get(key(b[at])) ?? []).slice(0, 32)) {
			let size = 0;

			while (
				isNew.has(at + size) &&
				isGone.has(from + size) &&
				!taken.has(from + size) &&
				key(a[from + size]) === key(b[at + size])
			)
				size++;
			if (size > (best?.size ?? 0))
				best = { fromA: from, fromB: at, size };
		}
		if (!best) continue;

		const letters = b
			.slice(at, at + best.size)
			.join('')
			.replaceAll(LETTERS, '').length;

		if (best.size >= MOVED.lines && letters >= MOVED.letters) {
			moved.push(best);
			told = at + best.size - 1;
			for (let one = 0; one < best.size; one++)
				taken.add(best.fromA + one);
		}
	}

	return moved;
};

/**
 * Compares two texts.
 *
 * @param before - the text before
 * @param after - the text after
 * @param options - what is not a change
 *
 * @returns their lines, and the parts that changed, in order
 */
export const diffText = (
	before: string,
	after: string,
	options: DiffOptions = {},
): Diff => {
	const a = cutLines(before);
	const b = cutLines(after);
	const key = keyer(options);
	const numbers = new Map<string, number>();
	const numbered = (texts: readonly string[]) =>
		Int32Array.from(lineKeys(texts, key), (said) => {
			const known = numbers.get(said) ?? numbers.size;

			numbers.set(said, known);

			return known;
		});
	const [one, other] = [numbered(a.texts), numbered(b.texts)];
	const spans = slide(
		diffLines(one, other, numbers.size),
		one,
		other,
		a.texts,
		b.texts,
	);
	const isEmpty = (lines: Lines, from: number, to: number) =>
		lines.texts.slice(from, to).every((text) => !text.trim());
	const blocks = spans.map((span): Block => {
		const { fromA, fromB, toA, toB } = span;

		return {
			...span,
			isQuiet:
				(options.ignoreEmpty &&
					isEmpty(a, fromA, toA) &&
					isEmpty(b, fromB, toB)) ||
				undefined,
			rows: pairRows(a.texts, b.texts, span),
		};
	});

	return {
		a,
		b,
		blocks,
		hasOnlyEnds:
			spans.length === 0 &&
			before !== after &&
			usualEnd(a) !== usualEnd(b),
		moved: findMoved(blocks, a.texts, b.texts),
	};
};

const isNothing = (lines: Diff['a'] | undefined) =>
	lines?.texts.length === 1 && lines.texts[0] === '';

/** How many lines a text has, as git counts them. */
const linesIn = (lines: Diff['a'] | undefined) =>
	lines ? lines.texts.length - (lines.texts.at(-1) === '' ? 1 : 0) : 0;

/**
 * How many lines were added and removed.
 *
 * @param diff - what changed
 *
 * @returns the counts
 */
export const countLines = ({
	a,
	b,
	blocks,
}: Partial<Pick<Diff, 'a' | 'b'>> & Pick<Diff, 'blocks'>) => {
	const told = blocks.filter(({ isQuiet }) => !isQuiet);

	// a file that comes or goes: the text with nothing is not a line of it
	if (told.length > 0 && isNothing(a))
		return { added: linesIn(b), removed: 0 };
	if (told.length > 0 && isNothing(b))
		return { added: 0, removed: linesIn(a) };

	return told.reduce(
		({ added, removed }, { fromA, fromB, toA, toB }) => ({
			added: added + toB - fromB,
			removed: removed + toA - fromA,
		}),
		{ added: 0, removed: 0 },
	);
};
