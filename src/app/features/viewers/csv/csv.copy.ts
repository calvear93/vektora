import {
	type CellValue,
	insertLines,
	setValues,
	type TextChange,
} from './csv.edit.ts';
import {
	type CsvSource,
	fieldOf,
	lineCount,
	readSource,
	valuesOf,
} from './csv.source.ts';

/** The forms some rows are copied in. */
export type CopyForm = 'csv' | 'json' | 'markdown';

/** Some rows with their titles. */
export interface CopiedRows {
	rows: ReadonlyArray<readonly string[]>;
	titles: readonly string[];
}

/** Names that are all different: a key of a JSON is there once. */
const distinct = (titles: readonly string[]) => {
	const used = new Set<string>();

	return titles.map((title) => {
		let name = title;

		for (let count = 2; used.has(name); count += 1)
			name = `${title} ${count}`;

		used.add(name);

		return name;
	});
};

/**
 * Some rows as a text to take somewhere else.
 *
 * @param rows - the rows, with their titles
 * @param form - what they are written as
 * @param separator - what separates the fields of a CSV
 *
 * @returns the text
 */
export const copyRows = (
	{ rows, titles }: CopiedRows,
	form: CopyForm,
	separator: string,
) => {
	if (form === 'csv')
		return [titles, ...rows]
			.map((values) =>
				values
					.map((value) => fieldOf(value, separator))
					.join(separator),
			)
			.join('\n');

	if (form === 'json') {
		const names = distinct(titles);

		return JSON.stringify(
			rows.map((values) =>
				Object.fromEntries(
					names.map((name, column) => [name, values[column] ?? '']),
				),
			),
			null,
			2,
		);
	}

	const line = (values: readonly string[]) =>
		`| ${values
			.map((value) =>
				value
					.replaceAll('\\', '\\\\')
					.replaceAll('|', '\\|')
					.replaceAll(/\r\n?|\n/gu, '<br>'),
			)
			.join(' | ')} |`;

	return [
		line(titles),
		line(titles.map(() => '---')),
		...rows.map(line),
	].join('\n');
};

/**
 * Some cells as a spreadsheet takes them: a tab between two, a line for each row.
 *
 * @param rows - their values
 *
 * @returns the text for the clipboard
 */
export const blockOf = (rows: ReadonlyArray<readonly string[]>) =>
	rows
		.map((values) => values.map((value) => fieldOf(value, '\t')).join('\t'))
		.join('\n');

/**
 * The cells of a text that was copied from a spreadsheet: one with a tab or a break in it
 * comes in quotes. A line with nothing is an empty cell.
 *
 * @param text - what the clipboard holds
 *
 * @returns the values of each row
 */
export const readBlock = (text: string) => {
	const source = readSource(text, '\t', { hasBlanks: true });

	return Array.from({ length: lineCount(source) }, (_, line) =>
		valuesOf(source, line),
	);
};

/** Where a block goes. */
export interface PastePlace {
	/** The columns on show from the first one of the place, in their order. */
	columns: readonly number[];
	/** The lines on show from the first one of the place, in their order. */
	lines: readonly number[];
	/** How many rows and columns are selected: one value fills them all. */
	size: { columns: number; rows: number };
	/** How many fields a new row has. */
	width: number;
}

/**
 * What writes a block of cells from a place on. A block that fits a whole number of times
 * in what is selected fills it; the rows there is no line for are new ones, at the end.
 *
 * @param source - the CSV
 * @param block - the values
 * @param place - where it goes
 *
 * @returns the changes, how big what was written is, and how many columns did not fit
 */
export const pasteBlock = (
	source: CsvSource,
	block: ReadonlyArray<readonly string[]>,
	{ columns, lines, size, width }: PastePlace,
): { changes: TextChange[]; columns: number; left: number; rows: number } => {
	const wide = Math.max(0, ...block.map((values) => values.length));

	if (wide === 0) return { changes: [], columns: 0, left: 0, rows: 0 };

	const times = (all: number, one: number) => (all % one === 0 ? all : one);
	const rows = times(size.rows, block.length);
	const taken = Math.min(columns.length, times(size.columns, wide));
	const cells: CellValue[] = [];
	const added: string[][] = [];

	for (let row = 0; row < rows; row += 1) {
		const values = block[row % block.length];
		const fresh = Array.from({ length: width }, () => '');

		for (let index = 0; index < taken; index += 1) {
			const value = values[index % wide] ?? '';
			const column = columns[index];

			if (row < lines.length)
				cells.push({ column, line: lines[row], value });
			else fresh[column] = value;
		}

		if (row >= lines.length) added.push(fresh);
	}

	return {
		changes: [
			...setValues(source, cells),
			...insertLines(source, lineCount(source), added),
		],
		columns: taken,
		left: Math.max(0, wide - columns.length),
		rows,
	};
};
