import { type Terminal } from '@xterm/xterm';

/** What a cell of xterm holds, as its rows give it and take it. */
interface CellData {
	bg: number;
	combinedData: string;
	content: number;
	extended: unknown;
	fg: number;
}

/** A row of xterm, by what no API gives of it: its cells can be written. */
interface Row {
	isWrapped: boolean;
	length: number;
	loadCell: (index: number, cell: CellData) => CellData;
	setCell: (index: number, cell: CellData) => void;
}

interface Held {
	_core?: {
		_bufferService?: {
			buffers?: {
				normal?: {
					lines: { get: (index: number) => Row | undefined; length: number };
					y: number;
					ybase: number;
				};
			};
		};
	};
}

/** One column wide, and nothing in it: what xterm leaves out as it wraps a row. */
const EMPTY = 1 << 22;
/** The letter of a cell, and the mark of the ones made of several. */
const LETTER = 0x3f_ff_ff;
const FILLS = new Set([0, 0x20, 0x25_00]);

/**
 * Empties what only fills the end of the rows, past a width: the spaces that carry the
 * ground of a line to the edge, and the rest of a rule. Each keeps its ground.
 *
 * A terminal that narrows wraps what does not fit. Claude Code draws the lines of a file
 * that changed as wide as the screen, and does not draw again what is out of sight: each
 * one left a piece of its ground alone in a row under it. What says something is still
 * wrapped, whole.
 *
 * @param terminal - the terminal, before it takes its new width
 * @param columns - the columns it will have
 */
export const emptyFill = (terminal: Terminal, columns: number) => {
	const buffer = (terminal as unknown as Held)._core?._bufferService?.buffers
		?.normal;

	if (!buffer || columns >= terminal.cols) return;

	const cell: CellData = {
		bg: 0,
		combinedData: '',
		content: 0,
		extended: undefined,
		fg: 0,
	};

	for (let at = 0; at < buffer.lines.length; at += 1) {
		const row = buffer.lines.get(at);

		// what is written goes on in another row, or is being written
		if (
			!row ||
			row.isWrapped ||
			buffer.lines.get(at + 1)?.isWrapped ||
			at === buffer.ybase + buffer.y
		)
			continue;

		for (let x = row.length - 1; x >= columns; x -= 1) {
			row.loadCell(x, cell);
			if (!FILLS.has(cell.content & LETTER)) break;

			cell.content = EMPTY;
			row.setCell(x, cell);
		}
	}
};
