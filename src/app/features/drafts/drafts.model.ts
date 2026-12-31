/*
 * What Claude writes to be taken elsewhere: a mail or a message, which it gives as a
 * quote, a piece of code or a table. It is read from the Markdown it wrote, and found
 * among the rows of its terminal to put its button there.
 */

export type DraftKind = 'code' | 'quote' | 'table';

/** One thing to copy from an answer. */
export interface Draft {
	id: string;
	kind: DraftKind;
	/** Its Markdown, without the marks of the quote; of a code, the code alone. */
	markdown: string;
	/** What names it among the others: its first words, or the language of its code. */
	title: string;
}

const FENCE = /^(?<mark>`{3,}|~{3,})/u;
const QUOTE = /^\s*> ?/u;

/** The line under the names of a table: a cell of it, between two bars. */
const RULE_CELL = /^:?-+:?$/u;

const isTableRule = (line = '') => {
	const cells = line
		.split('|')
		.map((cell) => cell.trim())
		.filter(Boolean);

	return cells.length > 0 && cells.every((cell) => RULE_CELL.test(cell));
};

const TITLE_LENGTH = 32;

/** The subject of a mail names it better than its first words. */
const SUBJECT = /^(?:asunto|subject)\s*:\s*/iu;

const plain = (line: string) =>
	line
		.replaceAll(/\[(?<label>[^[\]]*)\]\([^()]*\)/gu, '$<label>')
		.replaceAll(/^\s*(?:#+|[*+-])\s+|\*\*|__|`/gu, '')
		.trim();

const titleOf = (lines: readonly string[]) => {
	const line = plain(lines.find((one) => plain(one) !== '') ?? '').replace(
		SUBJECT,
		'',
	);

	return line.length > TITLE_LENGTH
		? `${line.slice(0, TITLE_LENGTH).trimEnd()}…`
		: line;
};

/** What begins something of its own: a list, a title, a code, a table, a rule. */
const BLOCK =
	/^\s*(?:[*+-]\s|\d+[).]\s|#{1,6}\s|`{3}|~{3}|\||>|(?:[*\-_]\s*){3,}$)/u;

/** Whether nothing goes on from a line: it has no words, or begins a block. */
const isBlock = (line: string) => line.trim() === '' || BLOCK.test(line);

/** Whether a line may go on with what the one before it says. */
const isGoingOn = (line: string) => !isBlock(line);

/** From this long on, a line that ends half way was broken to fit and not on purpose. */
const LONG_LINE = 60;

/**
 * Puts together what was broken only to fit: a long line that ends half way of a sentence,
 * with the next one going on with it. A mail with those breaks reads as a poem.
 *
 * @param lines - the lines of a quote
 *
 * @returns the lines that were meant
 */
export const unwrapped = (lines: readonly string[]): string[] => {
	const whole: string[] = [];
	let isCode = false;

	for (const line of lines) {
		const last = whole.at(-1);
		const isFence = /^\s*(?:`{3}|~{3})/u.test(line);

		if (
			last !== undefined &&
			!isCode &&
			!isFence &&
			last.length >= LONG_LINE &&
			// two blanks at the end are a break somebody asked for
			!/(?:[!.:;?…]["')*_»”]*|\\| {2})$/u.test(last) &&
			!/^\s*(?:#|\|)/u.test(last) &&
			/^\s*[\p{Ll}\p{N}"'(*[_`«“]/u.test(line) &&
			isGoingOn(line)
		)
			whole[whole.length - 1] = `${last} ${line.trimStart()}`;
		else whole.push(line);
		if (isFence) isCode = !isCode;
	}

	return whole;
};

/**
 * What there is to copy in an answer, in its order.
 *
 * @param answer - the Markdown of the answer
 * @param key - what makes the names of these ones their own
 *
 * @returns the drafts
 */
export const draftsOf = (answer: string, key: string): Draft[] => {
	const lines = answer.split(/\r?\n/u);
	const drafts: Draft[] = [];
	const add = (kind: DraftKind, title: string, body: readonly string[]) => {
		const first = body.findIndex((line) => line.trim() !== '');
		const markdown = body.slice(Math.max(first, 0)).join('\n').trimEnd();

		if (markdown)
			drafts.push({
				id: `${key}-${drafts.length}`,
				kind,
				markdown,
				title,
			});
	};
	/** The first line from one on that is not as asked. */
	const endFrom = (start: number, isPart: (line: string) => boolean) => {
		let end = start;

		while (end < lines.length && isPart(lines[end]!)) end += 1;

		return end;
	};

	for (let at = 0; at < lines.length;) {
		const line = lines[at]!;
		const mark = FENCE.exec(line.trimStart())?.groups?.mark;

		if (mark) {
			const end = endFrom(at + 1, (one) => {
				const text = one.trim();

				return !(
					text.length >= mark.length &&
					text.replaceAll(mark[0]!, '') === ''
				);
			});
			// inside a list it is written as far in as the list is
			const depth = line.length - line.trimStart().length;

			add(
				'code',
				line.trim().slice(mark.length).trim().split(/\s/u)[0]!,
				lines
					.slice(at + 1, end)
					.map((one) =>
						one.slice(
							Math.min(
								depth,
								one.length - one.trimStart().length,
							),
						),
					),
			);
			at = end + 1;
		} else if (QUOTE.test(line)) {
			let isText = true;
			const end = endFrom(at, (one) => {
				// a line with no mark after one with words goes on with them
				if (!QUOTE.test(one)) return isText && isGoingOn(one);

				isText = !isBlock(one.replace(QUOTE, ''));

				return true;
			});
			const body = unwrapped(
				lines.slice(at, end).map((one) => one.replace(QUOTE, '')),
			);

			add('quote', titleOf(body), body);
			at = end;
		} else if (line.includes('|') && isTableRule(lines[at + 1])) {
			const end = endFrom(at + 2, (one) => one.includes('|'));
			const body = lines.slice(at, end).map((one) => one.trim());

			add('table', titleOf(body[0]!.split('|')), body);
			at = end;
		} else at += 1;
	}

	return drafts;
};

/** The letters of a text alone: how it is wrapped and marked is of the screen. */
const letters = (text: string) =>
	text.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, '');

const wordsOf = ({ kind, markdown }: Draft) =>
	letters(
		kind === 'code' ? markdown : markdown.replaceAll(/\]\([^)]*\)/gu, ']'),
	);

/** What the rows of each kind have that no others do. Code has nothing. */
const MARKS: Readonly<Record<DraftKind, RegExp | null>> = {
	code: null,
	quote: /^\s*[│┃▌▎]/u,
	table: /[|│┌└├]/u,
};

/** The bar of a quote, with the blank that goes after it. */
const QUOTE_BAR = /^\s*[│┃▌▎] ?/u;

/** The room Claude leaves at the right of what it writes, in columns. */
const MARGIN = 4;

/** The shortest row that tells where it is from. */
const TELLING = 3;

/** How much of a draft its rows must have, for them to be it and not something alike. */
const ENOUGH = 0.6;

/** Where a draft is on the screen: its rows, and the column after its longest one. */
export interface DraftPlace {
	column: number;
	first: number;
	last: number;
}

const placeFrom = (
	rows: readonly string[],
	first: number,
	last: number,
): DraftPlace => ({
	first,
	last,
	column: Math.max(
		...rows.slice(first, last + 1).map((row) => row.trimEnd().length),
	),
});

/** Whether a row is of a quote: one of a table has a bar at its end too. */
const isQuoted = (row: string) =>
	MARKS.quote!.test(row) && !/^\s*│.*│\s*$/u.test(row);

/**
 * The rows of the quotes of a screen: each run of the ones that begin with its bar.
 *
 * @param rows - the rows that are seen
 *
 * @returns the first and the last row of each one
 */
export const quotesIn = (
	rows: readonly string[],
): Array<{ first: number; last: number }> => {
	const found: Array<{ first: number; last: number }> = [];

	for (const [index, row] of rows.entries()) {
		if (!isQuoted(row)) continue;

		const now = found.at(-1);

		if (now?.last === index - 1) now.last = index;
		else found.push({ first: index, last: index });
	}

	return found;
};

/**
 * Where a quote is. A row that is not drawn as it was written (a link with its address, a
 * letter the terminal changes) does not leave the rest of the quote without its place.
 */
const placeOfQuote = (
	rows: readonly string[],
	words: string,
): DraftPlace | undefined => {
	let place: DraftPlace | undefined;

	for (const { first, last } of quotesIn(rows)) {
		const said = rows
			.slice(first, last + 1)
			.map((row) => letters(row.replace(MARKS.quote!, '')));
		const isMine = said.map(
			(one) => one.length >= TELLING && words.includes(one),
		);
		const begin = isMine.indexOf(true);

		if (begin === -1) {
			// one of a word or two is itself, or it is nothing
			if (said.join('') === words && words)
				place = placeFrom(rows, first, last);
			continue;
		}

		const end = isMine.lastIndexOf(true);
		const total = said.slice(begin, end + 1).join('').length;
		const size = said.filter((_, index) => isMine[index]).join('').length;
		// one that goes past an edge of the screen is only seen in part
		const isCut = first === 0 || last === rows.length - 1;

		const isSeen = size >= words.length * ENOUGH;

		if (size >= total * ENOUGH && (isSeen || (isCut && size > 12))) {
			// the blanks and the odd rows at its ends are its own, unless another quote
			// goes on beside it
			const isAll = size >= said.join('').length * ENOUGH;

			place = placeFrom(
				rows,
				isAll ? first : first + begin,
				isAll ? last : first + end,
			);
		}
	}

	return place;
};

/**
 * What a quote says by the rows it is drawn in, for one whose words were not told: Claude
 * is still writing, or it was opened with no hooks. What was broken to fit is put together.
 *
 * @param rows - its rows, with what is bold between two asterisks
 * @param columns - how wide the screen is
 *
 * @returns the draft
 */
export const quoteFromRows = (
	rows: readonly string[],
	columns: number,
): Draft => {
	const lines: string[] = [];
	let before = '';

	for (const row of rows) {
		const line = row.replace(QUOTE_BAR, '').trimEnd();
		const [word = ''] = line.trimStart().split(' ');
		// as wide as it is drawn: its bar counts, and the asterisks do not
		const drawn = row.trimEnd().replaceAll('**', '');

		if (
			before &&
			isGoingOn(line) &&
			lines.length > 0 &&
			before.length + 1 + word.replaceAll('**', '').length >
				columns - MARGIN
		) {
			const last = lines.at(-1)!;
			const next = line.trimStart();

			lines[lines.length - 1] =
				// what is bold at the end of one and the beginning of the other is one
				last.endsWith('**') && next.startsWith('**')
					? `${last.slice(0, -2)} ${next.slice(2)}`
					: `${last} ${next}`;
		} else lines.push(line);
		before = line ? drawn : '';
	}

	const body = unwrapped(lines);
	const first = body.findIndex((line) => line.trim() !== '');
	const markdown = body.slice(Math.max(first, 0)).join('\n').trimEnd();

	return {
		id: `seen-${letters(markdown).slice(0, 40)}`,
		kind: 'quote',
		markdown,
		title: titleOf(body),
	};
};

/**
 * Where a draft is among the rows of a screen; the last place, when it is in many.
 *
 * @param rows - the rows that are seen
 * @param draft - the draft
 *
 * @returns its place; nothing when it is not seen
 */
export const placeOfDraft = (
	rows: readonly string[],
	draft: Draft,
): DraftPlace | undefined => {
	const words = wordsOf(draft);

	if (draft.kind === 'quote') return placeOfQuote(rows, words);

	const mark = MARKS[draft.kind];
	let place: DraftPlace | undefined;
	let before: number | undefined;
	let run: { first: number; last: number; size: number } | undefined;

	const close = () => {
		if (!run) return;

		// one that goes past an edge of the screen is only seen in part
		const isCut = run.first === 0 || run.last === rows.length - 1;

		if (run.size >= words.length * ENOUGH || (isCut && run.size > 12))
			place = placeFrom(rows, run.first, run.last);
		run = undefined;
	};

	for (const [index, row] of rows.entries()) {
		const said = letters(row);
		const isMarked = mark?.test(row) ?? row.trim() !== '';

		if (said.length < TELLING) {
			// it says too little to tell whose it is, and goes with the ones beside it: a
			// border, a brace, a short cell
			if (isMarked && run?.last === index - 1) run.last = index;
			else if (isMarked) before ??= index;
			else before = undefined;
			if (mark && !isMarked) close();
			continue;
		}
		if (isMarked && words.includes(said)) {
			run ??= { first: before ?? index, last: index, size: 0 };
			run.last = index;
			run.size += said.length;
		} else close();
		before = undefined;
	}

	close();

	return place;
};
