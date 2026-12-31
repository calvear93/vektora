/*
 * Reads what is written at the prompt of a shell from its screen: from the mark it leaves
 * at the end of its prompt (`OSC 133;B`) to the cursor. What the shell did with the keys
 * (its history, its own completion, what was pasted) is there as it is, with nothing to
 * guess.
 */
import { type IBufferCell, type Terminal } from '@xterm/xterm';

/** What is written at the prompt now. */
export interface PromptLine {
	/** What there is from the end of the prompt to the cursor. */
	text: string;
	/** Whether there is more of the word after the cursor. */
	isInside: boolean;
	/** Whether the shell shows, in grey, how it would go on with it. */
	isForetold: boolean;
	/** Where the cursor is on the screen, in cells. */
	x: number;
	y: number;
}

/** The greys shells write what they foretell in. */
const isFaint = (cell: IBufferCell) =>
	Boolean(cell.isDim()) ||
	Boolean(cell.isItalic()) ||
	(cell.isFgPalette() &&
		(cell.getFgColor() === 8 ||
			(cell.getFgColor() >= 236 && cell.getFgColor() <= 246)));

/** What reads the prompt of a terminal. */
export interface PromptReader {
	/** The prompt ends where the cursor is. */
	mark: () => void;
	/** Its line was sent: what comes now is of a program. */
	drop: () => void;
	/** What is written; nothing while no prompt waits. */
	read: () => PromptLine | undefined;
	/** Tells one prompt from the next. */
	readonly turn: number;
}

/**
 * Makes what reads the prompt of a terminal.
 *
 * @param terminal - the terminal
 *
 * @returns the reader
 */
export const createPromptReader = (terminal: Terminal): PromptReader => {
	let marker: ReturnType<Terminal['registerMarker']> | undefined;
	let column = 0;
	let prompt = '';
	let turn = 0;

	const rowAt = (row: number, from?: number, to?: number) =>
		terminal.buffer.active.getLine(row)?.translateToString(false, from, to) ??
		'';
	const drop = () => {
		marker?.dispose();
		marker = undefined;
	};

	return {
		drop,
		get turn() {
			return turn;
		},
		mark: () => {
			const { baseY, cursorX, cursorY } = terminal.buffer.active;

			drop();
			marker = terminal.registerMarker(0);
			column = cursorX;
			prompt = rowAt(baseY + cursorY, 0, cursorX);
			turn++;
		},
		read: () => {
			const { active } = terminal.buffer;

			if (!marker || marker.isDisposed || active.type !== 'normal')
				return undefined;

			const row = active.baseY + active.cursorY;
			const { line } = marker;

			// the screen was cleared, or drawn again some other way: what is there is not
			// known to be the line any more
			if (
				line < 0 ||
				row < line ||
				(row === line && active.cursorX < column) ||
				rowAt(line, 0, column) !== prompt
			)
				return undefined;

			let text = '';

			for (let at = line; at <= row; at++)
				text += rowAt(
					at,
					at === line ? column : 0,
					at === row ? active.cursorX : terminal.cols,
				);

			const next = active.getLine(row)?.getCell(active.cursorX);
			const hasMore = Boolean(next?.getChars().trim());
			const isForetold = hasMore && isFaint(next!);

			return {
				isForetold,
				isInside: hasMore && !isForetold,
				text,
				x: active.cursorX,
				y: active.cursorY,
			};
		},
	};
};
