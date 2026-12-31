/*
 * What was run in a terminal and what each command wrote, by the marks its shell leaves
 * around its prompt (`OSC 133`). Only where it is in the screen is held: the text is read
 * when it is asked for, and what is erased is gone from here too.
 */
import { type IMarker, type Terminal } from '@xterm/xterm';
import { type PromptLine } from '../complete/prompt.reader.ts';

/** A command that ended. */
export interface RanCommand {
	/** What was written, when it is known as it was: a line that was broken is not. */
	command?: string;
	/** What it ended with, for a shell that tells. */
	code?: number;
	/** How long it took, in milliseconds. */
	elapsed: number;
	/** Its first row and its last one, in all that the terminal holds. */
	first: number;
	last: number;
	/** The first row of what it wrote; after `last` when it wrote nothing. */
	wrote: number;
}

interface Held {
	begin: IMarker;
	/** The last row of what was written at the prompt. */
	typed: IMarker;
	/** The row after the last one of what it wrote. */
	end?: IMarker;
	command?: string;
	code?: number;
	at: number;
	elapsed: number;
}

/** How many are held of each terminal. */
const MOST = 500;

/**
 * Makes what follows the commands of a terminal.
 *
 * @param terminal - the terminal
 *
 * @returns what it is told with, and what finds a command by a row
 */
export const createCommandReader = (terminal: Terminal) => {
	let held: Held[] = [];
	let prompt: IMarker | undefined;
	let running: Held | undefined;

	const drop = (one?: Held) => {
		one?.begin.dispose();
		one?.typed.dispose();
		one?.end?.dispose();
	};
	const cursorRow = () =>
		terminal.buffer.active.baseY + terminal.buffer.active.cursorY;
	const isWrapped = (row: number) =>
		terminal.buffer.active.getLine(row)?.isWrapped ?? false;
	const isBlank = (row: number) =>
		!terminal.buffer.active.getLine(row)?.translateToString(true).trim();

	/** How it ended; a prompt that is drawn already has the cursor after it, in its row. */
	const ended = (code?: number, isDrawn = false) => {
		if (!running) return;

		const { cursorX } = terminal.buffer.active;
		const end = terminal.registerMarker(cursorX > 0 && !isDrawn ? 1 : 0);

		held.push({
			...running,
			...(code !== undefined && { code }),
			end,
			elapsed: Date.now() - running.at,
		});
		running = undefined;

		// what went out of the history, or was erased, is not there to be found
		const kept = held.filter(({ end: last }) => last && !last.isDisposed);

		for (const one of held) if (!kept.includes(one)) drop(one);
		for (const one of kept.splice(0, Math.max(0, kept.length - MOST)))
			drop(one);
		held = kept;
	};

	/** The end of what is on a line that goes on after the cursor. */
	const restOf = (row: number, from: number) => {
		let text =
			terminal.buffer.active
				.getLine(row)
				?.translateToString(false, from) ?? '';

		for (let at = row + 1; isWrapped(at); at += 1)
			text +=
				terminal.buffer.active.getLine(at)?.translateToString(false) ??
				'';

		return text.trimEnd();
	};

	return {
		ended: (code?: number) => ended(code),
		/** Its shell drew its prompt: what was running ended, also with nothing told. */
		prompted: () => {
			ended(undefined, true);
			prompt?.dispose();
			prompt = terminal.registerMarker(0);
		},
		/**
		 * A line was sent from the prompt.
		 *
		 * @param line - what was written, as the screen has it
		 * @param given - what goes with the Enter, still not on the screen
		 */
		began: (line: PromptLine, given = '') => {
			if (!prompt || prompt.isDisposed || running) return;

			const row = cursorRow();
			const { cursorX } = terminal.buffer.active;
			const command =
				line.text +
				given +
				(line.isInside && !given ? restOf(row, cursorX) : '');

			if (!command.trim()) return;

			let last = row;

			// what the shell foretells in grey goes away with the Enter, and its rows with it
			while (line.isInside && isWrapped(last + 1)) last += 1;
			// each row after the first is the same line, or somebody broke it
			const isOne = Array.from(
				{ length: row - prompt.line },
				(_, index) => isWrapped(prompt!.line + 1 + index),
			).every(Boolean);

			running = {
				at: Date.now(),
				begin: prompt,
				elapsed: 0,
				typed: terminal.registerMarker(
					last -
						row +
						(given
							? Math.floor(
									(cursorX + given.length - 1) /
										terminal.cols,
								)
							: 0),
				),
				...(isOne && { command: command.trimEnd() }),
			};
			prompt = undefined;
		},
		/** What was on the screen is not there any more. */
		forget: () => {
			for (const one of held) drop(one);
			drop(running);
			held = [];
			running = undefined;
		},
		/**
		 * The command a row is of.
		 *
		 * @param row - the row, in all that the terminal holds
		 *
		 * @returns the command; nothing for one that still runs
		 */
		at: (row: number): RanCommand | undefined => {
			if (terminal.buffer.active.type !== 'normal') return undefined;

			for (const one of held.toReversed()) {
				if (!one.end || one.end.isDisposed) continue;

				const first = one.begin.isDisposed ? 0 : one.begin.line;
				let wrote = one.typed.isDisposed ? 0 : one.typed.line + 1;
				let last = one.end.line - 1;

				// in a narrower window, what was typed takes more rows than it did
				while (wrote > 0 && wrote < last && isWrapped(wrote))
					wrote += 1;
				while (last >= wrote && isBlank(last)) last -= 1;
				if (row < first || row > last) continue;

				return {
					elapsed: one.elapsed,
					first,
					last,
					wrote,
					...(one.code !== undefined && { code: one.code }),
					...(one.command && { command: one.command }),
				};
			}

			return undefined;
		},
	};
};
