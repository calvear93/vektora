import { type FieldCell } from './claude-field.model.ts';

/** What Claude Code says under its box of what it has in the background: `1 shell`. */
const SAID =
	/(?:^|· )(?<said>\d+ (?:background tasks?|local agents?|monitors?|shells?))(?= ·|$)/u;

/** The line that ends the box a person writes in. */
const isEdge = (text: string) => /^─{2}.*─$/u.test(text);

const textOf = (cells: readonly FieldCell[]) =>
	cells
		.map(({ text }) => text)
		.join('')
		.trimEnd();

/**
 * Where Claude Code says what it has in the background, in a row of the screen. The same
 * words in an answer are not that: they are over its box.
 *
 * @param rows - the rows on show
 * @param at - the row
 *
 * @returns the columns the words are in, the last one left out; nothing in other rows
 */
export const jobsSaidOn = (
	rows: ReadonlyArray<readonly FieldCell[]>,
	at: number,
): { from: number; text: string; to: number } | undefined => {
	const cells = rows[at] ?? [];
	const found = SAID.exec(textOf(cells));
	const text = found?.groups?.said;

	if (!found || !text) return undefined;

	const edge = rows.findLastIndex((row) => isEdge(textOf(row)));

	if (edge === -1 || at <= edge) return undefined;

	const start = found.index + found[0].length - text.length;
	let length = 0;
	// a wide character takes two columns, and is one in the text
	const from = cells.findIndex((cell) => {
		const isStart = length === start && cell.text !== '';

		length += cell.text.length;

		return isStart;
	});

	return from === -1 ? undefined : { from, text, to: from + text.length };
};
