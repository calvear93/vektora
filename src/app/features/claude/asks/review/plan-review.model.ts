/*
 * The corrections of a plan: what the person strikes, replaces or comments of it, and
 * how Claude is told. Where each one is in the page is said by blocks and characters: the
 * page is drawn again now and then, and its elements do not last.
 */

/** What is asked of a piece of a plan. */
export type MarkKind = 'comment' | 'remove' | 'replace';

/** A run of characters of a block of the page. */
export interface Span {
	block: number;
	from: number;
	to: number;
}

/** A correction. */
export interface PlanMark {
	id: number;
	kind: MarkKind;
	/** What the piece says. */
	quote: string;
	spans: readonly Span[];
	/** What it is replaced with, or what is said of it; nothing when it goes away. */
	text: string;
}

/** The words the corrections are told with. */
export interface ReviewTexts {
	about: (quote: string, text: string) => string;
	intro: string;
	remove: (quote: string) => string;
	replace: (quote: string, text: string) => string;
}

/** How much of a piece is told: enough to find it. */
const QUOTED = 160;

/** What parts a note from the next, in pixels. */
const GAP = 8;

/** Words read in a minute. */
const PACE = 200;

const compare = (one: PlanMark, other: PlanMark) => {
	const [a, b] = [one.spans[0], other.spans[0]];

	if (!a || !b) return 0;

	return a.block - b.block || a.from - b.from || one.id - other.id;
};

/**
 * The corrections, in the order the plan is read.
 *
 * @param marks - the corrections, as they were made
 *
 * @returns them, in order
 */
export const inReadingOrder = (marks: readonly PlanMark[]) =>
	marks.toSorted(compare);

/**
 * Adds a correction. The same one made twice is one, with what was said last.
 *
 * @param marks - the ones there are
 * @param mark - the new one, with no id yet
 *
 * @returns all of them, the new one last
 */
export const addMark = (
	marks: readonly PlanMark[],
	mark: Omit<PlanMark, 'id'>,
): PlanMark[] => {
	if (mark.spans.length === 0) return [...marks];

	const where = JSON.stringify(mark.spans);

	return [
		...marks.filter(
			({ kind, spans }) =>
				kind !== mark.kind || JSON.stringify(spans) !== where,
		),
		{ ...mark, id: Math.max(0, ...marks.map(({ id }) => id)) + 1 },
	];
};

/** A piece of the plan as it is told: on one line, and cut when it is long. */
const quoted = (text: string) => {
	const line = text.replaceAll(/\s+/gu, ' ').trim();

	return line.length > QUOTED
		? `${line.slice(0, QUOTED - 1).trimEnd()}…`
		: line;
};

/**
 * What Claude is told: each correction on its line, and what is said of the whole plan.
 *
 * @param marks - the corrections
 * @param general - what is said of the whole plan
 * @param texts - the words it is told with
 *
 * @returns the message; empty when there is nothing to say
 */
export const reviewMessage = (
	marks: readonly PlanMark[],
	general: string,
	texts: ReviewTexts,
) => {
	const said = general.trim();

	// Claude shows it after a word of its own, `Error:`: it is said what it is
	if (marks.length === 0) return said && `${texts.intro} ${said}`;

	const lines = inReadingOrder(marks).map(({ kind, quote, text }, at) => {
		const piece = quoted(quote);
		const words = text.trim();
		const told =
			kind === 'remove'
				? texts.remove(piece)
				: kind === 'replace'
					? texts.replace(piece, words)
					: texts.about(piece, words);

		return `${at + 1}. ${told}`;
	});

	return [texts.intro, '', ...lines, ...(said ? ['', said] : [])].join('\n');
};

/**
 * Where each note goes at the margin: beside what it is about, or under the one before
 * when there is no room.
 *
 * @param notes - where each would go, and how tall it is, in order
 *
 * @returns the top of each
 */
export const stackNotes = (
	notes: ReadonlyArray<{ height: number; top: number }>,
) => {
	let free = 0;

	return notes.map(({ height, top }) => {
		const place = Math.max(top, free);

		free = place + height + GAP;

		return place;
	});
};

/**
 * How long a plan takes to read, and how many parts it has.
 *
 * @param plan - its Markdown
 *
 * @returns the minutes, one at least, and the parts
 */
export const readingOf = (plan: string) => {
	let isCode = false;
	const parts = plan.split('\n').filter((line) => {
		if (/^(?:```|~~~)/u.test(line)) isCode = !isCode;

		return !isCode && line.startsWith('## ');
	});
	const words = plan.split(/\s+/u).filter(Boolean).length;

	return {
		minutes: Math.max(1, Math.round(words / PACE)),
		sections: parts.length,
	};
};
