/** What Claude asks, apart from what it tells to answer it. */
export interface QuestionText {
	/** What goes with it: lines, lists, tables. Empty when there is only the question. */
	detail: string;
	question: string;
}

/** Longer than this, a first line says more than the question. */
const LONG = 120;

/**
 * Tells the question from its detail: it is the first line, or the last one when only
 * that one asks. A long line is cut after what it asks.
 *
 * @param text - what Claude wrote
 *
 * @returns the question, and the rest as it was written
 */
export const splitQuestion = (text: string): QuestionText => {
	const whole = text.replaceAll('\r\n', '\n').trim();
	const lines = whole.split('\n');
	const first = lines[0]!;
	const last = lines.at(-1)!;

	if (
		lines.length > 1 &&
		!first.includes('?') &&
		/\?[\s)*_]*$/u.test(last) &&
		lines.at(-2)!.trim() === ''
	)
		return {
			detail: lines.slice(0, -1).join('\n').trim(),
			question: last.trim(),
		};

	const asks = first.length > LONG ? first.indexOf('? ') + 1 : 0;
	const question = asks > 0 ? first.slice(0, asks) : first;

	return {
		detail: whole.slice(question.length).trim(),
		question: question.trim(),
	};
};

/** A line, and the picture or the sign it starts with. */
export interface DetailLine {
	mark: string;
	text: string;
}

/** A piece of a detail: lines as they were written, or what is read as a page. */
export type DetailBlock =
	{ kind: 'lines'; lines: DetailLine[] } | { kind: 'page'; text: string };

/** What makes a page of a line: a heading, a list, a quote, a table, some code. */
const PAGE =
	/^\s*(?:#{1,6}\s|[*+-]\s|\d+[).]\s|>|\||```|~~~|(?:[*\-_]\s*){3,}$)/u;

const FENCE = /^\s*(?:```|~~~)/u;

/** A picture, or a sign that is used as one. */
const MARK = /^[\p{Extended_Pictographic}•→■□▸►○●✓✗]/u;

const lineOf = (line: string): DetailLine => {
	const text = line.trim();
	const end = text.indexOf(' ');
	const mark = text.slice(0, Math.max(end, 0));

	return MARK.test(mark) && !/[\p{L}\p{N}]/u.test(mark)
		? { mark, text: text.slice(end).trim() }
		: { mark: '', text };
};

/**
 * The pieces of a detail, a blank line between them. A line is a line, as in the terminal:
 * read as Markdown they would run together.
 *
 * @param detail - the detail
 *
 * @returns its pieces, in order
 */
export const detailBlocks = (detail: string): DetailBlock[] => {
	const pieces: string[][] = [[]];
	let isCode = false;

	for (const line of detail.split('\n')) {
		if (FENCE.test(line)) isCode = !isCode;
		if (line.trim() === '' && !isCode) pieces.push([]);
		else pieces.at(-1)!.push(line);
	}

	const blocks: DetailBlock[] = [];

	for (const lines of pieces) {
		if (lines.length === 0) continue;

		if (!lines.some((line) => PAGE.test(line))) {
			blocks.push({ kind: 'lines', lines: lines.map(lineOf) });
			continue;
		}

		const before = blocks.at(-1);
		const text = lines.join('\n');

		if (before?.kind === 'page') before.text += `\n\n${text}`;
		else blocks.push({ kind: 'page', text });
	}

	return blocks;
};
