/** A cell of the screen: its column and its row in the whole buffer, both from 0. */
export interface Cell {
	x: number;
	y: number;
}

/** What is known of the screen to erase what is selected in the line being written. */
export interface ErasedSelection {
	/** Whether the arrows are sent as an application asked for them. */
	appCursor: boolean;
	/** Where the cursor is. */
	cursor: Cell;
	/** The cell after the last one that is selected. */
	end: Cell;
	/** The first cell that is selected. */
	start: Cell;
	/** Whether a row goes on from the one before: a line too long for the screen. */
	isWrapped: (row: number) => boolean;
	/** The text of a row between two columns, the last one not included. */
	textOf: (row: number, from: number, to: number) => string;
	/** How many columns the screen has. */
	columns: number;
}

const BACKSPACE = '\u007F';

/** The letters of a text, as a line editor counts them: one for each it moves over. */
const letters = (text: string) => [...text].length;

/**
 * The keys that erase what is selected, when it is in the line the cursor is in: the
 * arrows that take the cursor to its end, and a Backspace for each letter. That is how a
 * person would do it, so it works in any program that edits its line (a shell, Claude).
 * Nothing is known of where the prompt ends, and nothing needs to be: a line editor does
 * not go back past the start of what is written.
 *
 * @param screen - the selection, the cursor and how to read the rows
 *
 * @returns the keys; nothing when the selection is not in the line of the cursor
 */
export const eraseKeys = ({
	appCursor,
	columns,
	cursor,
	end,
	isWrapped,
	start,
	textOf,
}: ErasedSelection): string | undefined => {
	// the rows of the line the cursor is in: it and the ones it goes on from, or into
	let first = cursor.y;
	let last = cursor.y;

	while (first > 0 && isWrapped(first)) first -= 1;
	while (isWrapped(last + 1)) last += 1;

	const isEmpty = start.y === end.y && start.x >= end.x;
	// its end may be the start of the row after the last one: all of that row
	const lastRow = end.x === 0 ? end.y - 1 : end.y;

	if (isEmpty || start.y < first || lastRow > last || start.y > lastRow)
		return undefined;

	/** The text between two cells of the line, the second one not included. */
	const between = (from: Cell, to: Cell) => {
		let text = '';

		for (let row = from.y; row <= to.y; row += 1)
			text += textOf(
				row,
				row === from.y ? from.x : 0,
				row === to.y ? to.x : columns,
			);

		return text;
	};
	const isBefore = (one: Cell, other: Cell) =>
		one.y < other.y || (one.y === other.y && one.x < other.x);
	const erased = letters(between(start, end));

	if (erased === 0) return undefined;

	const left = appCursor ? '\u001BOD' : '\u001B[D';
	const right = appCursor ? '\u001BOC' : '\u001B[C';
	const moves = isBefore(end, cursor)
		? left.repeat(letters(between(end, cursor)))
		: right.repeat(letters(between(cursor, end)));

	return moves + BACKSPACE.repeat(erased);
};
