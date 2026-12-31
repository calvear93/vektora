import { fold } from '#libs/ui-core';

/*
 * A text looked for in what a terminal holds: its history and its screen.
 */

/** What is read of the buffer of a terminal: its rows, as xterm keeps them. */
export interface TerminalRows {
	getLine: (row: number) =>
		| {
				/** Whether it goes on from the row before: the line was too long for one. */
				isWrapped: boolean;
				translateToString: (trimRight?: boolean) => string;
		  }
		| undefined;
	length: number;
}

/** A place in a terminal that has the text. */
export interface TerminalMatch {
	/** The column it starts at, in its row. */
	column: number;
	/** How many letters it takes. */
	length: number;
	/** The row it starts at, from the top of the history. */
	row: number;
	/** The line it is in, or the part of it around the text. */
	text: string;
}

/** The most of a line that is given, and how much of it goes before the text. */
const EXCERPT = 160;
const BEFORE = 40;

/**
 * The lines of a terminal that have a text, the last written first: what was said a
 * moment ago is what is usually looked for. A line that wraps is one line. Accents
 * and case aside.
 *
 * @param rows - the rows of the terminal
 * @param columns - how many letters a row has
 * @param query - the text
 * @param limit - how many lines to give
 *
 * @returns the lines
 */
export const findInRows = (
	rows: TerminalRows,
	columns: number,
	query: string,
	limit: number,
): TerminalMatch[] => {
	const wanted = fold(query.trim());
	const found: TerminalMatch[] = [];

	if (!wanted) return found;

	let end = rows.length;

	while (end > 0 && found.length < limit) {
		let start = end - 1;

		while (start > 0 && rows.getLine(start)?.isWrapped) start -= 1;

		let line = '';

		for (let row = start; row < end; row += 1)
			// a row that goes on in the next is whole: its blanks at the end count
			line += rows.getLine(row)?.translateToString(row === end - 1) ?? '';

		const at = fold(line).indexOf(wanted);

		if (at !== -1) {
			const from = at <= BEFORE ? 0 : at - BEFORE;

			found.push({
				column: at % columns,
				length: wanted.length,
				row: start + Math.floor(at / columns),
				text: line.slice(from, from + EXCERPT).trim(),
			});
		}

		end = start;
	}

	return found;
};
