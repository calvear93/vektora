import { type Terminal } from '@xterm/xterm';

/** How many rows of one line are read each way: a file on one line has no end. */
const MOST = 40;

/** A line as it was written, with the cell each letter is in. */
export interface WholeLine {
	/** The cell of each letter of the text: its column and its row, from 0. */
	cells: Array<{ x: number; y: number }>;
	text: string;
}

/**
 * The line a row is of: one that is longer than the screen takes several.
 *
 * @param terminal - the terminal
 * @param row - the row, in all that it holds, from 0
 *
 * @returns the line
 */
export const wholeLineAt = (terminal: Terminal, row: number): WholeLine => {
	const buffer = terminal.buffer.active;
	const isRest = (y: number) => buffer.getLine(y)?.isWrapped ?? false;
	const cells: WholeLine['cells'] = [];
	let first = row;
	let text = '';

	while (isRest(first) && row - first < MOST) first -= 1;

	for (let y = first; y === first || (isRest(y) && y - row < MOST); y += 1) {
		const line = buffer.getLine(y);

		for (let x = 0; x < (line?.length ?? 0); x += 1) {
			const cell = line!.getCell(x);

			// the second half of a wide letter: it was read with the first
			if (!cell || cell.getWidth() === 0) continue;

			const letter = cell.getChars() || ' ';

			text += letter;
			for (let part = 0; part < letter.length; part += 1)
				cells.push({ x, y });
		}
	}

	return { cells, text };
};

/**
 * Some rows of a terminal as text, with the ones of a long line put together.
 *
 * @param terminal - the terminal
 * @param first - the first row
 * @param last - the last one
 *
 * @returns the lines
 */
export const textOfRows = (terminal: Terminal, first: number, last: number) => {
	const buffer = terminal.buffer.active;
	const lines: string[] = [];

	for (let index = first; index <= last; index += 1) {
		const line = buffer.getLine(index);
		const goesOn =
			index < last && (buffer.getLine(index + 1)?.isWrapped ?? false);
		const text = line?.translateToString(!goesOn, 0, terminal.cols) ?? '';

		if (line?.isWrapped && lines.length > 0)
			lines[lines.length - 1] += text;
		else lines.push(text);
	}

	return lines.join('\n').trimEnd();
};
