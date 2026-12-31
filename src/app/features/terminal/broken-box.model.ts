/*
 * The box a person writes to Claude in, drawn in pieces: its text over the line above
 * it, or a line cut in two rows. It happens when the program and the terminal stop
 * agreeing on where a row is. The program does not know, and goes on drawing over it:
 * only drawing everything again puts it right.
 */

import { modeIn } from '../agents/bar/claude-screen.model.ts';

/** What starts the line a person writes in, at the very edge. */
const PROMPT = '❯';

const RULE = '─';

const isRule = (row = '') => /^─+$/u.test(row);

/** Whether a line of the box was cut, and its rest is alone in the next row. */
const isCut = (row = '', next = '') =>
	isRule(row) && isRule(next) && next.length < row.length;

/**
 * Whether a row is a text over a line: it begins as one, and the line shows where the text
 * has its spaces. The name a line may carry has room at its sides.
 */
const isOverRule = (row = '') => /^─{1,3}[^\s─].*─/u.test(row);

/**
 * Whether what is written took the place of the line and of the prompt: the prompt is
 * under the second row of the text, so only the end of the box tells where it was.
 */
const isLifted = (rows: readonly string[]) => {
	const end = rows.findLastIndex(isRule);
	const start = rows.findLastIndex((row, at) => at < end && isOverRule(row));

	return (
		start !== -1 &&
		// the rows of the box go in from the edge, all of them
		rows.slice(start + 1, end).every((row) => /^(?: {2}|❯?$)/u.test(row))
	);
};

/** Whether a row is what Claude says under the box: its mode, or how to see its keys. */
const isFoot = (row: string) =>
	/^\s*[⏵⏸]+\s/u.test(row)
		? modeIn(row) !== undefined
		: /^\s*\? for shortcuts/u.test(row);

/**
 * Whether what goes under the box is in the row of its prompt: all of it was drawn a row
 * over its place, save the lines. Someone may write those very words: then the foot is
 * still under the box.
 */
const isFootInside = (rows: readonly string[], prompt: number, end: number) =>
	isFoot(rows[prompt]!.slice(PROMPT.length)) &&
	rows[prompt - 1]!.startsWith(RULE) &&
	!rows.slice(end + 1).some(isFoot);

/**
 * Whether the box on the screen is drawn in pieces.
 *
 * @param rows - the rows on show, without the spaces at their end
 *
 * @returns whether it is to be drawn again
 */
export const isBoxBroken = (rows: readonly string[]) => {
	if (isLifted(rows)) return true;

	const prompt = rows.findLastIndex((row) => row.startsWith(PROMPT));

	if (prompt < 1) return false;

	const over = rows[prompt - 1]!;
	const end = rows.findIndex((row, at) => at > prompt && isRule(row));

	if (isCut(rows[prompt - 2], over)) return true;
	if (end === -1) return false;
	if (isCut(rows[end], rows[end + 1])) return true;
	if (isFootInside(rows, prompt, end)) return true;

	// what is written is over the line, and its own row is empty. A line that carries a
	// name is not that: its box has both lines of one length
	return (
		rows[prompt] === PROMPT &&
		over.startsWith(RULE) &&
		!isRule(over) &&
		rows[end]!.length < over.length
	);
};

/** The keys that leave in the box something this does not follow. */
const BREAKS = /\p{Cc}/u;

/** What a pasted text comes between. */
const PASTED = ['\u001B[200~', '\u001B[201~'] as const;

/**
 * What a person has typed in the line they write, as far as their keys tell it.
 *
 * @param typed - what they had typed
 * @param data - what goes to the program now
 *
 * @returns what they have typed; nothing once it was sent, or changed in another way
 */
export const typedNow = (typed: string, data: string) => {
	if (data === '\u007F') return typed.slice(0, -1);

	const [start, end] = PASTED;
	const isPasted = data.startsWith(start) && data.endsWith(end);
	const text = isPasted ? data.slice(start.length, -end.length) : data;

	return BREAKS.test(text) ? '' : typed + text;
};

/** The letters that are enough to tell a text from another. */
const ENOUGH = 3;

/**
 * Whether what was typed is over the box, and the box is empty: its lines are whole, so
 * only what was typed tells it from the end of an answer.
 *
 * @param rows - the rows on show, without the spaces at their end
 * @param typed - what was typed and not sent
 *
 * @returns whether it is to be drawn again
 */
export const isTypedOver = (rows: readonly string[], typed: string) => {
	const text = typed.trim();
	const prompt = rows.findLastIndex((row) => row.startsWith(PROMPT));

	return (
		text.length >= ENOUGH &&
		prompt > 1 &&
		rows[prompt] === PROMPT &&
		rows[prompt - 1]!.startsWith(RULE) &&
		rows[prompt - 2]!.trim() !== '' &&
		// the last of its rows, when it took several
		text.endsWith(rows[prompt - 2]!.trim())
	);
};
