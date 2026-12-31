import { isBoxBroken } from './broken-box.model.ts';

/*
 * The box a person writes to Claude in, read from the screen: which letters are written,
 * where each is, and where the cursor is among them. Claude edits its text by keys alone;
 * with this, the terminal can offer what any other field does.
 */

/** A cell of the screen. */
export interface FieldCell {
	/** What it holds; nothing, for the second half of a wide character. */
	text: string;
	isDim: boolean;
}

/** A place the cursor can be at, and what is written after it. */
export interface FieldStop {
	/** The row, from the first one of the box. */
	row: number;
	/** The column of the screen. */
	x: number;
	/**
	 * What the arrow goes over: a letter, a piece that goes as one, the space or the break
	 * between two rows; nothing at the end.
	 */
	text: string;
}

export interface ClaudeField {
	/** The stop the cursor is at. */
	cursor: number;
	/** Whether what is written goes on over the first row in sight. */
	isCut: boolean;
	/** What each row says, to know whether it is still the same text. */
	rows: string[];
	/** The row of the screen of its first row. */
	top: number;
	stops: FieldStop[];
}

/** A place in the box, whatever the rows of the screen it is on. */
export type FieldPlace = Pick<FieldStop, 'row' | 'x'>;

/** Where what is written starts: after the prompt, and as far in the other rows. */
const INDENT = 2;

/** The columns Claude leaves free at the end of a row. */
const MARGIN = 2;

/** What Claude writes in the place of something long: the arrows go over all of it. */
const PIECE = /\[(?:Image|Pasted text|\.{3}Truncated text)[^\n[\]]*\]/gu;

/** A line of the box, with the name it may carry. */
const isEdge = (row: string) => /^─{2}.*─$/u.test(row);

const isFirstRow = (row: string) => /^[!❯](?:\s|$)/u.test(row);

const isNextRow = (row: string) => row.trim() === '' || row.startsWith('  ');

const textOf = (cells: readonly FieldCell[] = []) =>
	cells
		.map(({ text }) => text)
		.join('')
		.trimEnd();

/** How many columns some cells take, without what Claude only suggests after them. */
const endOf = (cells: readonly FieldCell[], cursorX: number | undefined) => {
	let end = cells.length;
	const skip = (isLeft: (cell: FieldCell) => boolean) => {
		while (end > INDENT && isLeft(cells[end - 1])) end -= 1;
	};
	const isBlank = ({ text }: FieldCell) => text === ' ';

	skip(isBlank);

	const last = [...textOf(cells.slice(0, end)).matchAll(PIECE)].at(-1);
	const isPiece =
		last !== undefined && last.index + last[0].length === last.input.length;

	if (!isPiece) {
		const whole = end;

		skip((cell) => cell.isDim || isBlank(cell));
		// the letter under the cursor is not dim, and is of the suggestion too
		if (end < whole && cursorX !== undefined && end === cursorX + 1)
			end = cursorX;
		// spaces the person wrote before it are not told from the ones around it
		else if (end < whole && cursorX === undefined) end = whole;
	}

	return cursorX === undefined ? end : Math.max(end, cursorX, INDENT);
};

/** The letters of a row and the pieces that go as one, with the column of each. */
const lettersOf = (cells: readonly FieldCell[], end: number) => {
	const letters: Array<{ text: string; x: number }> = [];

	for (let x = INDENT; x < end; x += 1)
		if (cells[x].text !== '') letters.push({ text: cells[x].text, x });

	const line = letters.map(({ text }) => text).join('');
	const pieces = [...line.matchAll(PIECE)].map(({ 0: text, index }) => ({
		from: index,
		text,
		to: index + text.length,
	}));
	const found: typeof letters = [];
	let at = 0;

	for (const letter of letters) {
		const piece = pieces.find(({ from, to }) => at >= from && at < to);

		if (!piece) found.push(letter);
		else if (piece.from === at) found.push({ ...letter, text: piece.text });
		at += letter.text.length;
	}

	return found;
};

/**
 * What is between two rows. Claude cuts a line that is too long where it has a space, and
 * a word that takes all of a row wherever it ends: only a row with room for the word that
 * follows ends where the person went to a new line.
 */
const between = (
	end: number,
	next: readonly FieldCell[],
	nextEnd: number,
	columns: number,
) => {
	const last = columns - MARGIN;

	if (end >= last) return '';

	const word = next
		.slice(INDENT, nextEnd)
		.findIndex(({ text }) => text === ' ');
	const wide = word === -1 ? Math.max(0, nextEnd - INDENT) : word;

	return wide > 0 && end + 1 + wide > last ? ' ' : '\n';
};

/**
 * The stop a place of the box is at: the last one of its row that is not past it.
 *
 * @param stops - the places of the cursor
 * @param place - the place
 *
 * @returns its index
 */
export const stopAt = (
	stops: readonly FieldStop[],
	{ row, x }: FieldPlace,
): number => {
	const found = stops.findLastIndex(
		(stop) => stop.row < row || (stop.row === row && stop.x <= x),
	);

	// before the first letter of a row, it is that letter
	if (stops[found]?.row !== row) {
		const first = stops.findIndex((stop) => stop.row === row);

		if (first !== -1) return first;
	}

	return Math.max(found, 0);
};

/**
 * Reads the box from the screen. The cursor has to be in it: what only looks like it, in
 * an answer or in what another program shows, is not.
 *
 * @param screen - the rows on show, where the cursor is and how many columns there are
 *
 * @returns the box; nothing when it is not there, or it is drawn in pieces
 */
export const readField = ({
	columns,
	cursor,
	rows,
}: {
	columns: number;
	cursor: { x: number; y: number };
	rows: ReadonlyArray<readonly FieldCell[]>;
}): ClaudeField | undefined => {
	const texts = rows.map(textOf);
	const bottom = texts.findIndex(
		(text, index) => index > cursor.y && isEdge(text),
	);

	if (bottom === -1 || cursor.x < INDENT) return undefined;

	let top = cursor.y;

	while (top > 0 && !isFirstRow(texts[top]) && isNextRow(texts[top - 1]))
		top -= 1;
	if (
		top > 0 &&
		!isFirstRow(texts[top]) &&
		!isEdge(texts[top - 1]) &&
		isFirstRow(texts[top - 1])
	)
		top -= 1;

	const isWhole = isFirstRow(texts[top]) && top > 0 && isEdge(texts[top - 1]);
	const isCut = !isWhole && (top === 0 || isEdge(texts[top - 1]));

	if (!isWhole && !isCut) return undefined;
	if (!texts.slice(isWhole ? top + 1 : top, bottom).every(isNextRow))
		return undefined;
	if (isWhole && isBoxBroken(texts)) return undefined;

	const written = rows.slice(top, bottom);
	const ends = written.map((cells, row) =>
		endOf(cells, row === cursor.y - top ? cursor.x : undefined),
	);
	const stops = written.flatMap((cells, row): FieldStop[] => {
		const isLast = row === written.length - 1;
		const text = isLast
			? ''
			: between(ends[row], written[row + 1], ends[row + 1], columns);

		return [
			...lettersOf(cells, ends[row]).map((letter) => ({
				...letter,
				row,
			})),
			// a word cut in two has no place between its halves
			...(isLast || text !== '' ? [{ row, text, x: ends[row] }] : []),
		];
	});

	return {
		cursor: stopAt(stops, { row: cursor.y - top, x: cursor.x }),
		isCut,
		rows: written.map((cells, row) =>
			textOf(cells.slice(INDENT, ends[row])),
		),
		stops,
		top,
	};
};

/**
 * What is written between two stops.
 *
 * @param field - the box
 * @param from - a stop
 * @param to - another one, before or after it
 *
 * @returns the text
 */
export const textBetween = (
	{ stops }: Pick<ClaudeField, 'stops'>,
	from: number,
	to: number,
) =>
	stops
		.slice(Math.min(from, to), Math.max(from, to))
		.map(({ text }) => text)
		.join('');

const kindOf = (text: string | undefined) => {
	if (!text || /^\s$/u.test(text)) return 'space';

	return /^[\p{L}\p{M}\p{N}_]+$/u.test(text) ? 'word' : 'sign';
};

/**
 * The word, or the run of signs, a stop is in: what a press twice takes.
 *
 * @param field - the box
 * @param at - the stop
 *
 * @returns where it starts and where it ends
 */
export const wordAt = (
	{ stops }: Pick<ClaudeField, 'stops'>,
	at: number,
): [number, number] => {
	// after the last letter of a line, it is the word that ends there
	const isPast =
		(!stops[at]?.text || stops[at].text === '\n') &&
		at > 0 &&
		stops[at - 1].text !== '\n';
	const inside = isPast ? at - 1 : at;
	const kind = kindOf(stops[inside]?.text);
	const isSame = (index: number) =>
		Boolean(stops[index]?.text) &&
		stops[index].text !== '\n' &&
		kindOf(stops[index].text) === kind;
	let from = inside;
	let to = inside;

	while (isSame(from - 1)) from -= 1;
	while (isSame(to)) to += 1;

	return [from, to];
};

/**
 * The line a stop is in, however many rows it takes: what a press three times takes.
 *
 * @param field - the box
 * @param at - the stop
 *
 * @returns where it starts and where it ends
 */
export const lineAt = (
	{ stops }: Pick<ClaudeField, 'stops'>,
	at: number,
): [number, number] => {
	let from = at;
	let to = at;

	while (from > 0 && stops[from - 1].text !== '\n') from -= 1;
	while (to < stops.length - 1 && stops[to].text !== '\n') to += 1;

	return [from, to];
};

/** What a key does to the end of a selection. */
export type FieldMove =
	| 'down'
	| 'end'
	| 'first'
	| 'last'
	| 'left'
	| 'right'
	| 'start'
	| 'up'
	| 'wordLeft'
	| 'wordRight';

/**
 * Where a key takes a stop to.
 *
 * @param field - the box
 * @param at - the stop
 * @param move - what the key does
 *
 * @returns the stop it goes to
 */
export const moveStop = (
	{ stops }: Pick<ClaudeField, 'stops'>,
	at: number,
	move: FieldMove,
): number => {
	const last = stops.length - 1;
	const { row, x } = stops[at];

	switch (move) {
		case 'down':
			return row === stops[last].row
				? last
				: stopAt(stops, { row: row + 1, x });
		case 'end':
			return stops.findLastIndex((stop) => stop.row === row);
		case 'first':
			return 0;
		case 'last':
			return last;
		case 'left':
			return Math.max(at - 1, 0);
		case 'right':
			return Math.min(at + 1, last);
		case 'start':
			return stops.findIndex((stop) => stop.row === row);
		case 'up':
			return row === 0 ? 0 : stopAt(stops, { row: row - 1, x });
		case 'wordLeft': {
			let to = at;

			while (to > 0 && kindOf(stops[to - 1].text) === 'space') to -= 1;

			return to === 0 ? 0 : wordAt({ stops }, to - 1)[0];
		}
		case 'wordRight': {
			let to = at;

			if (kindOf(stops[to].text) !== 'space')
				[, to] = wordAt({ stops }, to);
			while (to < last && kindOf(stops[to].text) === 'space') to += 1;

			return to;
		}
	}
};

/** A run of cells to mark, in a row of the box. */
export interface FieldMark {
	row: number;
	from: number;
	to: number;
}

/**
 * The cells a selection takes, row by row. A row that ends inside it shows one more, as
 * the break is selected too.
 *
 * @param field - the box
 * @param from - a stop
 * @param to - another one, before or after it
 *
 * @returns the runs of cells
 */
export const marksOf = (
	{ stops }: Pick<ClaudeField, 'stops'>,
	from: number,
	to: number,
): FieldMark[] => {
	const start = stops[Math.min(from, to)];
	const end = stops[Math.max(from, to)];

	if (!start || !end || start === end) return [];

	return Array.from({ length: end.row - start.row + 1 }, (_, index) => {
		const row = start.row + index;
		const last = stops.findLast((stop) => stop.row === row);

		return {
			row,
			from: row === start.row ? start.x : INDENT,
			to: row === end.row ? end.x : (last?.x ?? INDENT) + 1,
		};
	}).filter((mark) => mark.to > mark.from);
};
