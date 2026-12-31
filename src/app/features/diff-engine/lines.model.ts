/*
 * A text as its lines, and back. The end of the last line is a line of its own, empty,
 * when the text finishes in a break: a break added there is a line like any other.
 */

export interface Lines {
	/** What parts each line from the next: `\n`, `\r\n`, or nothing after the last. */
	ends: string[];
	texts: string[];
}

/** What parts two lines, as an editor sees it. */
const BREAK = /\r\n?|\n/gu;

/**
 * Cuts a text in its lines.
 *
 * @param text - the text
 *
 * @returns its lines, at least one
 */
export const cutLines = (text: string): Lines => {
	const texts: string[] = [];
	const ends: string[] = [];
	let from = 0;

	for (const { 0: end, index } of text.matchAll(BREAK)) {
		texts.push(text.slice(from, index));
		ends.push(end);
		from = index + end.length;
	}
	texts.push(text.slice(from));
	ends.push('');

	return { ends, texts };
};

/** What the end of a text is known by: an empty line is something else. */
const END = '\0end';

/**
 * What the lines of a text are compared by.
 *
 * @param texts - the lines
 * @param key - what a line is compared by
 *
 * @returns a key for each
 */
export const lineKeys = (
	texts: readonly string[],
	key: (line: string) => string = (line) => line,
) =>
	texts.map((text, at) =>
		at > 0 && at === texts.length - 1 && text === '' ? END : key(text),
	);

/**
 * What parts most of the lines of a text.
 *
 * @param lines - the lines
 *
 * @returns the break; nothing for a text of one line
 */
export const usualEnd = ({ ends }: Lines) => {
	const counts = new Map<string, number>();

	for (const end of ends)
		if (end) counts.set(end, (counts.get(end) ?? 0) + 1);

	return [...counts].toSorted((one, other) => other[1] - one[1]).at(0)?.[0];
};

/** A line on its way to a text: what it says, and what parted it from the next. */
export interface TakenLine {
	/** Nothing for one that takes what is usual in the text it goes to. */
	end: string | undefined;
	text: string;
}

/**
 * Puts lines together in a text.
 *
 * @param lines - the lines, in order
 * @param usual - what parts the ones that do not say it
 *
 * @returns the text
 */
export const joinLines = (lines: readonly TakenLine[], usual = '\n') =>
	lines
		.map(({ end, text }, at) =>
			at === lines.length - 1 ? text : text + (end || usual),
		)
		.join('');
