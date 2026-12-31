import {
	type Block,
	type Diff,
	type Row,
} from '../../diff-engine/diff.model.ts';
import { diffLetters } from '../../diff-engine/words.model.ts';

/*
 * How a comparison is laid out: which lines are marked in each text, where one is given
 * room for the lines only the other has, and which ones are folded away. All of it in
 * lines, from 0, for whatever draws it.
 */

/** What a line is: it came, it went, it is another now, or it is somewhere else. */
export type LineKind = 'added' | 'changed' | 'moved' | 'removed';

/** Room before a line, for what is beside it. Past the last line, it goes at the end. */
export interface Gap {
	/** The line it goes before. */
	at: number;
	/** How many lines it is as tall as. */
	lines: number;
}

/** Lines that are the same, put away: from here to there. */
export interface Fold {
	from: number;
	to: number;
	/** What tells it from the others: the line of the text before it starts at. */
	id: number;
	/** What it puts away, when it is not lines that are the same. */
	kind?: 'removed';
}

/** What is put over lines that were taken away and are open, to put them away again. */
export interface Bar {
	/** The line it goes before. */
	at: number;
	id: number;
	/** How many lines it is over. */
	lines: number;
}

/** Letters of a line that changed. */
export interface Letters {
	from: number;
	line: number;
	to: number;
}

/** All that is drawn over a text. */
export interface Dress {
	/** Only with lines that were taken away and can be put away again. */
	bars: Bar[];
	folds: Fold[];
	gaps: Gap[];
	kinds: Map<number, LineKind>;
	letters: Letters[];
}

export interface FoldOptions {
	/** Whether lines that are the same are put away. */
	hasFolds: boolean;
	/** Whether the person opened the one that starts at a line. */
	isOpen: (id: number) => boolean;
	/** Whether lines with nothing in their place are put away too. */
	foldsRemoved?: boolean;
	/** The lines of the text before something is written about: they stay in sight. */
	noted?: readonly number[];
}

/** How tall what stands for lines that are put away is, in lines. */
export const FOLD_LINES = 1.25;

/** How many lines around a change stay in sight, and how many are worth folding. */
const AROUND = 3;
const LEAST = 4;

/** One line alone takes less room than what would stand for it. */
const LEAST_REMOVED = 2;

const emptyDress = (): Dress => ({
	bars: [],
	folds: [],
	gaps: [],
	kinds: new Map(),
	letters: [],
});

/** Adds room before a line, together with the one there is already. */
const addGap = ({ gaps }: Dress, at: number, lines: number) => {
	const last = gaps.at(-1);

	if (last?.at === at) last.lines += lines;
	else if (lines > 0) gaps.push({ at, lines });
};

/** The lines each text has between its changes, and those that are put away. */
const foldsOf = ({ a, b, blocks }: Diff, { hasFolds, isOpen }: FoldOptions) => {
	const folds: Array<{ a: Fold; b: Fold }> = [];

	if (!hasFolds) return folds;

	let [atA, atB] = [0, 0];
	const ends: ReadonlyArray<Pick<Block, 'fromA' | 'toA' | 'toB'>> = [
		...blocks,
		{ fromA: a.texts.length, toA: a.texts.length, toB: b.texts.length },
	];

	for (const [index, { fromA, toA, toB }] of ends.entries()) {
		// by the start and by the end of the file nothing has to stay in sight
		const from = atA + (index === 0 ? 0 : AROUND);
		const to = fromA - (index === ends.length - 1 ? 0 : AROUND);

		if (to - from >= LEAST && !isOpen(from))
			folds.push({
				a: { from, id: from, to },
				b: { from: from - atA + atB, id: from, to: to - atA + atB },
			});
		[atA, atB] = [toA, toB];
	}

	return folds;
};

/** Lines one after the other that were taken away, with nothing in their place. */
interface Run {
	from: number;
	to: number;
}

/** Those of a part that can be put away. One that was moved is not gone. */
const runsOf = (
	{ isQuiet, rows }: Block,
	moved: ReadonlySet<number>,
	{ foldsRemoved, noted = [] }: FoldOptions,
) => {
	const runs: Run[] = [];

	if (!foldsRemoved || isQuiet) return runs;

	for (const { a, b } of rows) {
		if (a === undefined || b !== undefined || moved.has(a)) continue;

		const last = runs.at(-1);

		if (last?.to === a) last.to = a + 1;
		else runs.push({ from: a, to: a + 1 });
	}

	return runs.filter(
		({ from, to }) =>
			to - from >= LEAST_REMOVED &&
			!noted.some((line) => line >= from && line < to),
	);
};

/** The lines that were moved, in each text. */
const movedIn = ({ moved }: Diff) => {
	const lines = { a: new Set<number>(), b: new Set<number>() };

	for (const { fromA, fromB, size } of moved)
		for (let at = 0; at < size; at++) {
			lines.a.add(fromA + at);
			lines.b.add(fromB + at);
		}

	return lines;
};

/** Marks the lines of a row, and the letters of them that changed. */
const markRow = (
	{ a, b }: Diff,
	row: Row,
	moved: ReturnType<typeof movedIn>,
	{ one, other }: { one: Dress; other: Dress },
) => {
	if (row.a !== undefined && row.b !== undefined) {
		one.kinds.set(row.a, 'changed');
		other.kinds.set(row.b, 'changed');
		for (const { fromA, fromB, toA, toB } of diffLetters(
			a.texts[row.a],
			b.texts[row.b],
		)) {
			if (toA > fromA)
				one.letters.push({ from: fromA, line: row.a, to: toA });
			if (toB > fromB)
				other.letters.push({ from: fromB, line: row.b, to: toB });
		}
	} else if (row.a !== undefined)
		one.kinds.set(row.a, moved.a.has(row.a) ? 'moved' : 'removed');
	else if (row.b !== undefined)
		other.kinds.set(row.b, moved.b.has(row.b) ? 'moved' : 'added');
};

/**
 * The two texts side by side, each line across from the one it was.
 *
 * @param diff - what changed
 * @param options - what is folded away
 *
 * @returns what is drawn over each text
 */
export const splitLayout = (diff: Diff, options: FoldOptions) => {
	const one = emptyDress();
	const other = emptyDress();
	const moved = movedIn(diff);

	for (const block of diff.blocks) {
		let [atA, atB] = [block.fromA, block.fromB];
		const runs = runsOf(block, moved.a, options);

		for (const row of block.rows) {
			const run = runs.find(
				({ from, to }) =>
					row.a !== undefined && row.a >= from && row.a < to,
			);
			const isAway = run && !options.isOpen(run.from);

			if (run && row.a === run.from) {
				const { from, to } = run;

				// what stands for them, or is over them, has its room in the other
				addGap(other, atB, FOLD_LINES);
				if (isAway)
					one.folds.push({ from, id: from, kind: 'removed', to });
				else one.bars.push({ at: from, id: from, lines: to - from });
			}
			if (row.a === undefined) addGap(one, atA, 1);
			if (row.b === undefined && !isAway) addGap(other, atB, 1);
			if (row.a !== undefined) atA = row.a + 1;
			if (row.b !== undefined) atB = row.b + 1;
			if (!block.isQuiet) markRow(diff, row, moved, { one, other });
		}
	}
	for (const { a, b } of foldsOf(diff, options)) {
		one.folds.push(a);
		other.folds.push(b);
	}

	return { a: one, b: other };
};

/** Lines that are not there any more, shown before a line of the text there is. */
export interface Gone {
	/** The line they go before. */
	at: number;
	from: number;
	to: number;
	/** When they can be put away: whether they are. */
	isAway?: boolean;
}

/** The lines of a part that went, split where some can be put away. */
const goneOf = (block: Block, runs: readonly Run[], options: FoldOptions) => {
	const gone: Gone[] = [];
	const { fromA, fromB: at, toA } = block;
	let from = fromA;

	for (const run of runs) {
		if (run.from > from) gone.push({ at, from, to: run.from });
		gone.push({ at, ...run, isAway: !options.isOpen(run.from) });
		from = run.to;
	}
	if (toA > from) gone.push({ at, from, to: toA });

	return gone;
};

/**
 * How tall lines that went are drawn, with what stands for them or is over them.
 *
 * @param gone - the lines
 *
 * @returns how many lines tall
 */
export const goneHeight = ({ from, isAway, to }: Gone) =>
	(isAway === undefined ? 0 : FOLD_LINES) + (isAway ? 0 : to - from);

/**
 * One text with both: what went is shown before what came.
 *
 * @param diff - what changed
 * @param options - what is folded away
 *
 * @returns what is drawn over the text after, the lines that went, and what is drawn
 *   over them
 */
export const unifiedLayout = (diff: Diff, options: FoldOptions) => {
	const one = emptyDress();
	const other = emptyDress();
	const moved = movedIn(diff);
	const gone: Gone[] = [];

	for (const block of diff.blocks) {
		gone.push(...goneOf(block, runsOf(block, moved.a, options), options));
		if (!block.isQuiet)
			for (const row of block.rows)
				markRow(diff, row, moved, { one, other });
	}
	// one text says that a line came or went, not that it is another
	for (const [dress, kind] of [
		[one, 'removed'],
		[other, 'added'],
	] as const)
		for (const [line, now] of dress.kinds)
			if (now === 'changed') dress.kinds.set(line, kind);
	for (const { b } of foldsOf(diff, options)) other.folds.push(b);

	return { a: one, b: other, gone };
};

/**
 * The changes in some lines the person chose: the ones on their side, and the ones
 * across from them. With all of a part chosen, all of it is.
 *
 * @param diff - what changed
 * @param side - the text the lines are of
 * @param from - the first line
 * @param to - the last line
 *
 * @returns the rows chosen, of each part; empty when no change is among them
 */
export const rowsIn = (
	{ blocks }: Pick<Diff, 'blocks'>,
	side: 'a' | 'b',
	from: number,
	to: number,
) => {
	const chosen = new Map<number, Set<Row>>();

	for (const [index, { rows }] of blocks.entries()) {
		const isIn = (row: Row) => {
			const line = row[side];

			return line !== undefined && line >= from && line <= to;
		};
		const first = rows.findIndex(isIn);

		if (first === -1) continue;

		const mine = rows.filter((row) => row[side] !== undefined);
		const last = rows.findLastIndex(isIn);

		chosen.set(
			index,
			new Set(mine.every(isIn) ? rows : rows.slice(first, last + 1)),
		);
	}

	return chosen;
};
