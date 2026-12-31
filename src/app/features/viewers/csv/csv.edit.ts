import {
	type CsvSource,
	fieldOf,
	lineCount,
	valueAt,
	widthOf,
} from './csv.source.ts';

/** A stretch of a text that another one takes the place of. */
export interface TextChange {
	from: number;
	insert: string;
	to: number;
}

/** A value for a cell, by its line and its place in it. */
export interface CellValue {
	column: number;
	line: number;
	value: string;
}

/**
 * A text with some changes made to it.
 *
 * @param text - the text
 * @param changes - the changes, in their order and with none over another
 *
 * @returns the text, changed
 */
export const applyChanges = (text: string, changes: readonly TextChange[]) => {
	const parts: string[] = [];
	let at = 0;

	for (const { from, insert, to } of changes) {
		parts.push(text.slice(at, from), insert);
		at = to;
	}

	return parts.join('') + text.slice(at);
};

/**
 * What takes some changes back.
 *
 * @param text - the text before them
 * @param changes - the changes
 *
 * @returns the changes that leave the text as it was
 */
export const invertChanges = (
	text: string,
	changes: readonly TextChange[],
): TextChange[] => {
	let moved = 0;

	return changes.map(({ from, insert, to }) => {
		const start = from + moved;

		moved += insert.length - (to - from);

		return {
			from: start,
			insert: text.slice(from, to),
			to: start + insert.length,
		};
	});
};

const startOf = ({ lines, starts }: CsvSource, line: number) =>
	starts[lines[line]];

const endOf = ({ ends, lines }: CsvSource, line: number) =>
	ends[lines[line + 1] - 1];

/** How long what breaks a line at a place is: nothing at the end of the text. */
const breakAt = (text: string, at: number) =>
	text.startsWith('\r\n', at) ? 2 : /[\n\r]/u.test(text[at] ?? '') ? 1 : 0;

/** How long what breaks a line right before a place is. */
const breakBefore = (text: string, at: number) =>
	text.slice(at - 2, at) === '\r\n'
		? 2
		: at > 0 && /[\n\r]/u.test(text[at - 1])
			? 1
			: 0;

/** Fields as a line of the file. With nothing in it, a line is not a row: it has quotes. */
const lineOf = (fields: readonly string[], separator: string) =>
	fields.length === 1 && fields[0] === '' ? '""' : fields.join(separator);

const rawAt = ({ ends, starts, text }: CsvSource, field: number) =>
	text.slice(starts[field], ends[field]);

/** The fields of a line, as they are written. */
const rawFields = (source: CsvSource, line: number) =>
	Array.from({ length: widthOf(source, line) }, (_, column) =>
		rawAt(source, source.lines[line] + column),
	);

/** What writes a value in a line that has no field for it: the ones before it are empty. */
const addFields = (
	source: CsvSource,
	line: number,
	values: ReadonlyMap<number, string>,
): TextChange | undefined => {
	const width = widthOf(source, line);
	const last = Math.max(
		...[...values].map(([column, value]) => (value ? column : -1)),
	);

	if (last < width) return undefined;

	const at = endOf(source, line);
	const insert = Array.from(
		{ length: last - width + 1 },
		(_, index) =>
			source.separator +
			fieldOf(values.get(width + index) ?? '', source.separator),
	).join('');

	return { from: at, insert, to: at };
};

/**
 * What writes some values: each over the field it was in, and nothing else.
 *
 * @param source - the CSV
 * @param cells - the values; one that is what the cell says already changes nothing
 *
 * @returns the changes
 */
export const setValues = (
	source: CsvSource,
	cells: readonly CellValue[],
): TextChange[] => {
	const byLine = new Map<number, Map<number, string>>();

	for (const { column, line, value } of cells) {
		const values = byLine.get(line) ?? new Map<number, string>();

		values.set(column, value);
		byLine.set(line, values);
	}

	return [...byLine]
		.toSorted(([one], [other]) => one - other)
		.flatMap(([line, values]) => {
			const width = widthOf(source, line);
			const changes = [...values]
				.filter(
					([column, value]) =>
						column < width &&
						value !== valueAt(source, line, column),
				)
				.toSorted(([one], [other]) => one - other)
				.map(([column, value]): TextChange => {
					const field = source.lines[line] + column;
					const written = fieldOf(
						value,
						source.separator,
						rawAt(source, field).startsWith('"'),
					);

					return {
						from: source.starts[field],
						insert: width === 1 ? lineOf([written], '') : written,
						to: source.ends[field],
					};
				});
			const added = addFields(source, line, values);

			return added ? [...changes, added] : changes;
		});
};

/**
 * What writes new lines.
 *
 * @param source - the CSV
 * @param at - the line they go before; the count of lines, after the last one
 * @param rows - their values
 *
 * @returns the changes
 */
export const insertLines = (
	source: CsvSource,
	at: number,
	rows: ReadonlyArray<readonly string[]>,
): TextChange[] => {
	if (rows.length === 0) return [];

	const { lineEnd, separator, text } = source;
	const written = rows.map((values) =>
		lineOf(
			values.map((value) => fieldOf(value, separator)),
			separator,
		),
	);

	if (at < lineCount(source)) {
		const place = startOf(source, at);

		return [
			{
				from: place,
				insert: written.map((line) => line + lineEnd).join(''),
				to: place,
			},
		];
	}

	const place = at === 0 ? text.length : endOf(source, at - 1);

	return [
		{
			from: place,
			insert: (at === 0 ? '' : lineEnd) + written.join(lineEnd),
			to: place,
		},
	];
};

/**
 * What writes some lines again after the last one of them, letter by letter.
 *
 * @param source - the CSV
 * @param first - the first line
 * @param last - the last one
 *
 * @returns the changes
 */
export const duplicateLines = (
	source: CsvSource,
	first: number,
	last: number,
): TextChange[] => {
	const at = endOf(source, last);

	return [
		{
			from: at,
			insert:
				source.lineEnd + source.text.slice(startOf(source, first), at),
			to: at,
		},
	];
};

/**
 * What takes some lines away, each with its break.
 *
 * @param source - the CSV
 * @param lines - the lines
 *
 * @returns the changes
 */
export const removeLines = (
	source: CsvSource,
	lines: readonly number[],
): TextChange[] => {
	const { text } = source;
	const changes = lines
		.toSorted((one, other) => one - other)
		.map((line): TextChange => {
			const end = endOf(source, line);

			return {
				from: startOf(source, line),
				insert: '',
				to: end + breakAt(text, end),
			};
		});

	// the file ended with no break: it still does, and the line before gives its own
	if (
		changes.length > 0 &&
		breakAt(text, endOf(source, lineCount(source) - 1)) === 0
	) {
		let first = changes.length - 1;

		if (changes[first].to !== text.length) return changes;
		while (first > 0 && changes[first - 1].to === changes[first].from)
			first -= 1;

		changes[first].from -= breakBefore(text, changes[first].from);
	}

	return changes;
};

/**
 * What takes some lines one place up or down: the one that was there goes to the other side.
 *
 * @param source - the CSV
 * @param first - the first line
 * @param last - the last one
 * @param step - down (1) or up (-1)
 *
 * @returns the changes; none past an end
 */
export const moveLines = (
	source: CsvSource,
	first: number,
	last: number,
	step: -1 | 1,
): TextChange[] => {
	const [top, split, bottom] =
		step === 1 ? [first, last, last + 1] : [first - 1, first - 1, last];

	if (top < 0 || bottom >= lineCount(source)) return [];

	const { text } = source;
	const from = startOf(source, top);
	const middle = endOf(source, split);
	const next = startOf(source, split + 1);
	const to = endOf(source, bottom);

	return [
		{
			from,
			insert:
				text.slice(next, to) +
				text.slice(middle, next) +
				text.slice(from, middle),
			to,
		},
	];
};

/** What writes the fields of each line in another way: the lines that stay as they were are left. */
const rewriteLines = (
	source: CsvSource,
	next: (fields: string[], line: number) => string[],
	separator = source.separator,
): TextChange[] =>
	Array.from({ length: lineCount(source) }, (_, line) => {
		const from = startOf(source, line);
		const to = endOf(source, line);

		return {
			from,
			insert: lineOf(next(rawFields(source, line), line), separator),
			to,
		};
	}).filter(({ from, insert, to }) => insert !== source.text.slice(from, to));

/**
 * What writes a new column.
 *
 * @param source - the CSV
 * @param at - its place; a line that does not get to it stays as it is
 * @param valueOf - what it says in each line
 *
 * @returns the changes
 */
export const insertColumn = (
	source: CsvSource,
	at: number,
	valueOf: (line: number) => string,
) =>
	rewriteLines(source, (fields, line) =>
		at > fields.length
			? fields
			: fields.toSpliced(at, 0, fieldOf(valueOf(line), source.separator)),
	);

/**
 * What takes some columns away.
 *
 * @param source - the CSV
 * @param columns - the columns
 *
 * @returns the changes
 */
export const removeColumns = (source: CsvSource, columns: readonly number[]) =>
	rewriteLines(source, (fields) =>
		fields.filter((_, column) => !columns.includes(column)),
	);

/**
 * What takes a column to another place.
 *
 * @param source - the CSV
 * @param from - its place
 * @param to - the one it goes to
 *
 * @returns the changes
 */
export const moveColumn = (source: CsvSource, from: number, to: number) =>
	rewriteLines(source, (fields) => {
		if (fields.length <= Math.min(from, to)) return fields;

		const whole = [
			...fields,
			...Array.from(
				{ length: Math.max(from, to) + 1 - fields.length },
				() => '',
			),
		];

		return whole.toSpliced(from, 1).toSpliced(to, 0, whole[from]);
	});

/**
 * What writes the file with something else between its fields. Its line for Excel says it
 * too, when it has one.
 *
 * @param source - the CSV
 * @param separator - the new one
 *
 * @returns the changes
 */
export const changeSeparator = (
	source: CsvSource,
	separator: string,
): TextChange[] => {
	const told = source.text.slice(0, 7).toLowerCase().indexOf('sep=');
	const isTold = told === 0 || (told === 1 && source.text.startsWith('"'));

	return [
		...(isTold
			? [{ from: told + 4, insert: separator, to: told + 5 }]
			: []),
		...rewriteLines(
			source,
			(fields, line) =>
				fields.map((raw, column) =>
					raw.startsWith('"')
						? fieldOf(
								valueAt(source, line, column),
								separator,
								true,
							)
						: raw.includes(separator)
							? fieldOf(raw, separator)
							: raw,
				),
			separator,
		),
	];
};
