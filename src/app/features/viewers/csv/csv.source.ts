/**
 * A CSV as it is written: where each of its fields is in the text. The table is drawn from
 * it, and what is changed is written over the field it was in, so the rest of the file
 * stays letter by letter as it was.
 */
export interface CsvSource {
	/** Where each field starts and ends, quotes included, one after the other. */
	ends: Int32Array;
	starts: Int32Array;
	/** The first field of each line that holds something, and one past the last. */
	lines: Int32Array;
	/** What ends most of its lines. */
	lineEnd: string;
	separator: string;
	text: string;
	/** The line a quote was opened in and never closed, by its place; -1 for none. */
	unclosed: number;
}

const QUOTE = 34;
const LF = 10;
const CR = 13;

/** What can separate the fields, in the order one is taken when several fit as well. */
export const SEPARATORS = [';', ',', '\t', '|'] as const;

/** How many lines tell what separates the fields. */
const LOOKED_AT = 60;

/** The first line some programs write to tell Excel the separator: `sep=;`. */
const DIRECTIVE = /^"?sep=(?<mark>.)"?(?:\r\n|\r|\n|$)/iu;

const isEnd = (code: number) => code === LF || code === CR;

/** A list of numbers that grows with no copy for each. */
const createList = () => {
	let held = new Int32Array(1024);
	let size = 0;

	return {
		done: () => held.slice(0, size),
		size: () => size,
		drop: () => {
			size -= 1;
		},
		push: (value: number) => {
			if (size === held.length) {
				const next = new Int32Array(held.length * 2);

				next.set(held);
				held = next;
			}

			held[size] = value;
			size += 1;
		},
	};
};

/**
 * Where a quoted field ends, from its first quote: what goes after its last quote is of it
 * too. A quote that is never closed takes the rest of the text.
 */
const quotedEnd = (text: string, start: number, separator: number) => {
	let at = start + 1;

	for (;;) {
		const quote = text.indexOf('"', at);

		if (quote === -1) return { end: text.length, isClosed: false };
		if (text.charCodeAt(quote + 1) === QUOTE) at = quote + 2;
		else {
			at = quote + 1;
			break;
		}
	}

	while (at < text.length) {
		const code = text.charCodeAt(at);

		if (code === separator || isEnd(code)) break;

		at += 1;
	}

	return { end: at, isClosed: true };
};

/** Reads the fields of a text, up to a number of lines. */
const scan = (
	text: string,
	separator: string,
	{ from = 0, hasBlanks = false, most = Infinity } = {},
) => {
	const starts = createList();
	const ends = createList();
	const lines = createList();
	const mark = separator.charCodeAt(0);
	let at = from;
	let unclosed = -1;
	let crlf = 0;
	let bare = 0;

	/** Reads one field, and leaves the place at what ends it. */
	const readField = () => {
		starts.push(at);

		if (text.charCodeAt(at) === QUOTE) {
			const { end, isClosed } = quotedEnd(text, at, mark);

			at = end;
			if (!isClosed) unclosed = lines.size();
		} else
			while (at < text.length) {
				const code = text.charCodeAt(at);

				if (code === mark || isEnd(code)) break;

				at += 1;
			}

		ends.push(at);
	};

	while (at < text.length && lines.size() < most) {
		const start = at;
		const first = starts.size();

		readField();

		while (at < text.length && text.charCodeAt(at) === mark) {
			at += 1;
			readField();
		}

		// a line with nothing in it is no row: it stays in the text, and is not told
		if (at === start && !hasBlanks) {
			starts.drop();
			ends.drop();
		} else lines.push(first);

		if (at >= text.length) break;

		if (text.charCodeAt(at) === CR && text.charCodeAt(at + 1) === LF) {
			at += 2;
			crlf += 1;
		} else {
			at += 1;
			bare += 1;
		}
	}

	lines.push(starts.size());

	return {
		ends: ends.done(),
		lineEnd: crlf > 0 && crlf >= bare ? '\r\n' : '\n',
		lines: lines.done(),
		starts: starts.done(),
		unclosed,
	};
};

/** The value of a field as it is written: with no quotes around it, nor doubled inside. */
const unquoted = (raw: string) => {
	if (raw.charCodeAt(0) !== QUOTE) return raw;

	let close = 1;

	while (close < raw.length) {
		const quote = raw.indexOf('"', close);

		if (quote === -1) return raw.slice(1).replaceAll('""', '"');
		if (raw.charCodeAt(quote + 1) !== QUOTE) {
			close = quote;
			break;
		}

		close = quote + 2;
	}

	return (
		raw.slice(1, close).replaceAll('""', '"') +
		// what somebody wrote after the quote that closed is told as it is
		raw.slice(close + 1)
	);
};

/** How well a separator explains the first lines: how many agree, and in how many fields. */
const fitOf = (text: string, separator: string) => {
	const { ends, lines, starts } = scan(text, separator, { most: LOOKED_AT });
	const widths = new Map<number, number>();

	for (let line = 0; line < lines.length - 1; line += 1) {
		const width = lines[line + 1] - lines[line];

		widths.set(width, (widths.get(width) ?? 0) + 1);
	}

	const [width, count] = [...widths].reduce(
		(best, one) => (one[1] > best[1] ? one : best),
		[1, 0],
	);
	// `1,5;2,3` has as many commas in each line: they are decimal marks
	let isDecimal = separator === ',';

	for (let field = 1; isDecimal && field < starts.length; field += 1)
		if (ends[field - 1] + 1 === starts[field])
			isDecimal =
				/\d$/u.test(text.slice(starts[field - 1], ends[field - 1])) &&
				/^\d+(?:;|$)/u.test(text.slice(starts[field], ends[field]));

	return {
		isDecimal,
		separator,
		share: count / Math.max(1, lines.length - 1),
		width,
	};
};

/**
 * What separates the fields of a text: what the first lines agree on, and not only the
 * first one, whose titles may have a comma of their own.
 *
 * @param text - the text
 *
 * @returns the separator; a comma for a text with one column
 */
export const findSeparator = (text: string) => {
	const told = DIRECTIVE.exec(text);

	if (told) return told.groups!.mark;

	const fits = SEPARATORS.map((one) => fitOf(text, one)).filter(
		({ width }) => width > 1,
	);
	const sure = fits.filter(({ share }) => share >= 0.8);
	const [best] = (sure.length > 0 ? sure : fits).toSorted(
		(one, other) =>
			Number(one.isDecimal) - Number(other.isDecimal) ||
			(sure.length > 0 ? 0 : other.share - one.share) ||
			other.width - one.width,
	);

	return best?.separator ?? ',';
};

/**
 * Reads where each field of a CSV is.
 *
 * @param text - what the file holds
 * @param separator - what separates its fields; found in the text when not given
 * @param options - how it is read
 * @param options.hasBlanks - whether a line with nothing in it is a row too
 *
 * @returns the text, with its fields
 */
export const readSource = (
	text: string,
	separator?: string,
	{ hasBlanks = false } = {},
): CsvSource => {
	const from = DIRECTIVE.exec(text)?.[0].length ?? 0;
	const used = separator ?? findSeparator(text);

	return { ...scan(text, used, { from, hasBlanks }), separator: used, text };
};

/**
 * How many lines hold something, the one of the titles too.
 *
 * @param source - the CSV
 *
 * @returns the count
 */
export const lineCount = ({ lines }: CsvSource) => lines.length - 1;

/**
 * How many fields a line has.
 *
 * @param source - the CSV
 * @param line - the line, by its place among the ones that hold something
 *
 * @returns the count
 */
export const widthOf = ({ lines }: CsvSource, line: number) =>
	lines[line + 1] - lines[line];

/**
 * The value of a field.
 *
 * @param source - the CSV
 * @param line - its line
 * @param column - its place in it
 *
 * @returns its value; an empty text for one the line does not have
 */
export const valueAt = (source: CsvSource, line: number, column: number) => {
	const field = source.lines[line] + column;

	return field < source.lines[line + 1]
		? unquoted(source.text.slice(source.starts[field], source.ends[field]))
		: '';
};

/**
 * The values of a line.
 *
 * @param source - the CSV
 * @param line - the line
 *
 * @returns its values, as many as it has
 */
export const valuesOf = (source: CsvSource, line: number) =>
	Array.from({ length: widthOf(source, line) }, (_, column) =>
		valueAt(source, line, column),
	);

/**
 * A value as it is written in a field: in quotes when it needs them.
 *
 * @param value - the value
 * @param separator - what separates the fields
 * @param isQuoted - whether it goes in quotes anyway, as the one it takes the place of
 *
 * @returns the field
 */
export const fieldOf = (value: string, separator: string, isQuoted = false) =>
	isQuoted || value.includes(separator) || /[\n\r"]/u.test(value)
		? `"${value.replaceAll('"', '""')}"`
		: value;

/** Where the lines of a CSV that hold something else than the rest are. */
export interface Irregular {
	/** How many fields the most of them have. */
	width: number;
	/** The ones with more or with less, by their place. */
	lines: number[];
}

/**
 * The lines with more or less fields than the one of the titles.
 *
 * @param source - the CSV
 *
 * @returns those lines, and how many fields were expected
 */
export const irregularLines = (source: CsvSource): Irregular => {
	const count = lineCount(source);
	const width = count === 0 ? 0 : widthOf(source, 0);
	const lines: number[] = [];

	for (let line = 1; line < count; line += 1)
		if (widthOf(source, line) !== width) lines.push(line);

	return { lines, width };
};
