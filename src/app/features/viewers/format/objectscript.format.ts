import { StringStream } from '@codemirror/language';
import {
	objectscript,
	type ObjectScriptState,
	type Zone,
} from '../languages/objectscript.mode.ts';
import { FormatError } from './format.error.ts';

/*
 * Sets the indentation of ObjectScript by its braces, and takes away the spaces at the
 * end of its lines and the empty lines that repeat. Nothing else: the case of the
 * commands, their short forms and what is inside a line stay as they were written.
 *
 * Where a position means something, the line is left alone: at the first column (a
 * label), after the points of the old blocks, and inside a comment, a text in another
 * language or a statement that goes on.
 */

/** What is known of a line before it is changed. */
interface Line {
	/** How many braces were open before it, and how many it closes at its start. */
	closes: number;
	depth: number;
	/** Whether it is code whose indentation says nothing. */
	isFree: boolean;
	/** Whether it goes on with the statement of the line before it. */
	isRest: boolean;
	/** Whether not even the spaces at its end can be touched. */
	isUntouchable: boolean;
	text: string;
	zone: Zone;
	/** Whether the braces around it are those of the routine: `label() {`. */
	hasProcedure: boolean;
}

const leading = (text: string) => /^[\t ]*/u.exec(text)![0];

/** What a line leaves open at its end, for the next one. */
const goesOn = (state: ObjectScriptState) =>
	state.zone === 'code' &&
	(state.parens > 0 || state.sql > 0 || state.markup > 0 || state.inComment);

/** Reads the lines, with the reader that colours them. */
const readLines = (texts: readonly string[]): Line[] => {
	const state = objectscript.startState!(4) as ObjectScriptState;
	let hasProcedure = false;
	let isRest = false;
	let opened = 0;

	const lines = texts.map((text, index): Line => {
		const { depth, inComment, zone } = state;
		const isOther = zone === 'other';
		const stream = new StringStream(text, 4, 4);
		let isInvalid = false;

		if (depth === 0) hasProcedure = false;

		while (!stream.eol()) {
			const before = state.depth;
			const wasCode = state.zone === 'code';
			const parens = state.parens;
			const style = objectscript.token(stream, state);
			const current = stream.current();

			if (style === 'invalid') isInvalid = true;

			if (wasCode && style === 'bracket' && current === '}') {
				// the brace of the method, with others still open inside it
				if (state.zone === 'class' && before > 0)
					throw new FormatError(
						'a brace is not closed',
						opened,
						'unclosed',
					);
				if (
					state.zone === 'code' &&
					before === 0 &&
					parens === 0 &&
					state.parens === 0
				)
					throw new FormatError(
						'a brace closes nothing',
						index + 1,
						'unopened',
					);
			}

			if (wasCode && state.depth > before) {
				opened = index + 1;
				// `label(x) public {`: its braces are the body, not a block of it
				if (before === 0 && !state.isClass && /^[\w%]/u.test(text))
					hasProcedure = true;
			}

			stream.start = stream.pos;
		}

		const trimmed = text.trim();
		const line: Line = {
			closes: /^\}+/u.exec(trimmed)?.[0].length ?? 0,
			depth,
			hasProcedure,
			isRest,
			text,
			zone,
			isFree:
				zone === 'code' &&
				!inComment &&
				!isInvalid &&
				!isRest &&
				leading(text) !== '' &&
				trimmed !== '' &&
				// the points of an old block, and what the compiler reads itself
				!/^(?:\.[\s\w.]|#(?!dim\b|;|#))/iu.test(trimmed),
			// a string with no end may be one that goes on: its spaces are its own
			isUntouchable: isOther || isInvalid || inComment,
		};

		isRest = goesOn(state);

		return line;
	});

	if (state.zone === 'code' && state.depth > 0)
		throw new FormatError('a brace is not closed', opened, 'unclosed');

	return lines;
};

/** How deep a line of code is: outside a procedure its first level is one in. */
const levelOf = ({ closes, depth, hasProcedure }: Line) =>
	Math.max(0, depth - closes + (hasProcedure ? 0 : 1));

/** The step a file is indented with: what the first level of its code has most often. */
const stepOf = (lines: readonly Line[], usual: string) => {
	const seen = new Map<string, number>();

	for (const line of lines) {
		if (!line.isFree || levelOf(line) !== 1) continue;

		const space = leading(line.text);

		seen.set(space, (seen.get(space) ?? 0) + 1);
	}

	return (
		[...seen].toSorted(([, one], [, other]) => other - one)[0]?.[0] ?? usual
	);
};

/** The lines with something, with no space around them: what must stay the same. */
const essence = (lines: readonly string[]) =>
	lines.map((line) => line.trim()).filter(Boolean);

/**
 * Formats a class or a routine of ObjectScript.
 *
 * @param text - the text, with its lines ended by `\n`
 * @param step - what indents a level; the one the file has most when not given
 *
 * @returns the text, formatted
 */
export const formatObjectScript = (text: string, step?: string) => {
	const lines = readLines(text.trimEnd().split('\n'));
	const unit = step ?? stepOf(lines, '\t');
	/** How much the last statement moved: what goes on with it moves along. */
	let moved: { from: string; to: string } | null = null;
	const out: string[] = [];

	for (const line of lines) {
		if (line.isFree) {
			const to = unit.repeat(levelOf(line));

			moved = { from: leading(line.text), to };
			out.push(to + line.text.trim());
			continue;
		}

		const kept = line.isUntouchable ? line.text : line.text.trimEnd();

		if (line.isRest && moved && kept.startsWith(moved.from))
			out.push(moved.to + kept.slice(moved.from.length));
		// one empty line says as much as three
		else if (kept !== '' || line.isUntouchable || out.at(-1) !== '')
			out.push(kept);
	}

	// it can only have moved lines: anything else would be a fault of this reader
	const [before, after] = [
		essence(lines.map((line) => line.text)),
		essence(out),
	];

	if (before.join('\n') !== after.join('\n'))
		throw new FormatError('the text would change', 1, 'unsafe');

	return `${out.join('\n')}\n`;
};
