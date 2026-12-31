import {
	type DbCell,
	type DbColumn,
	type DbEngine,
} from '../../ipc/ipc.model.ts';

/**
 * A value as it is read in a table.
 *
 * @param cell - the value
 *
 * @returns its text; empty for none
 */
export const textOf = (cell: DbCell | undefined): string => {
	if (cell === null || cell === undefined) return '';
	if (typeof cell !== 'object') return String(cell);

	return 'hex' in cell ? `0x${cell.hex}` : cell.text;
};

/**
 * A date as it is read with the day first. Only its writing changes: neither its hour nor
 * its zone, that are the ones the server said.
 *
 * @param text - a date, as `2026-12-31`, with or without its hour
 *
 * @returns the date; the same text for what is not one
 */
export const dayFirst = (text: string) =>
	text.replace(
		/^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})(?:T(?=\d)|(?=\s|$))/u,
		(whole, year: string, month: string, day: string) =>
			`${day}-${month}-${year}${whole.endsWith('T') ? ' ' : ''}`,
	);

/** Whether a value is only the beginning of what there is. */
export const isCut = (cell: DbCell | undefined) =>
	typeof cell === 'object' &&
	cell !== null &&
	('text' in cell || cell.size > cell.hex.length / 2);

/**
 * How many values of some rows are only their beginning: what is copied or kept of them
 * is not all there was.
 *
 * @param rows - the rows
 *
 * @returns how many are cut
 */
export const countCut = (
	rows: ReadonlyArray<readonly (DbCell | undefined)[]>,
) =>
	rows.reduce(
		(count, row) => count + row.filter((cell) => isCut(cell)).length,
		0,
	);

/** A column a grid sorts by. */
export interface GridSort {
	column: number;
	isDescending: boolean;
}

/**
 * What a press on a title sorts by: up, then down, then as the server gave it.
 *
 * @param sort - what it is sorted by
 * @param column - the title pressed
 *
 * @returns the next one
 */
export const nextSort = (
	sort: GridSort | undefined,
	column: number,
): GridSort | undefined => {
	if (sort?.column !== column) return { column, isDescending: false };

	return sort.isDescending ? undefined : { column, isDescending: true };
};

const isNone = (cell: DbCell | undefined) =>
	cell === null || cell === undefined;

/**
 * The text of each row in small letters, kept while the row is: a search of every key
 * does not join and lower a hundred thousand rows again.
 */
const lowered = new WeakMap<readonly DbCell[], string>();

const loweredOf = (row: readonly DbCell[]) => {
	let text = lowered.get(row);

	if (text === undefined) {
		text = row.map(textOf).join('\n').toLowerCase();
		lowered.set(row, text);
	}

	return text;
};

/** Two numbers written in full, with no digit lost: more than a page can hold. */
const compareNumbers = (one: string, other: string) => {
	const difference = Number(one) - Number(other);

	if (difference !== 0) return difference;

	const whole = /^-?\d+$/u;

	return whole.test(one) && whole.test(other)
		? Number(BigInt(one) - BigInt(other))
		: 0;
};

/**
 * The rows on show, by their place in the result: the ones that have what is searched, in
 * the order asked for. What has no value goes last either way.
 *
 * @param rows - the rows
 * @param columns - their columns
 * @param search - what is searched, case aside
 * @param sort - the column they are sorted by
 *
 * @returns the places of the rows
 */
export const placesShown = (
	rows: readonly DbCell[][],
	columns: readonly DbColumn[],
	search: string,
	sort: GridSort | undefined,
): number[] => {
	const words = search.toLowerCase().split(/\s+/u).filter(Boolean);
	const places = rows.flatMap((row, place) => {
		if (words.length === 0) return [place];

		const all = loweredOf(row);

		return words.every((word) => all.includes(word)) ? [place] : [];
	});

	if (!sort) return places;

	const { column, isDescending } = sort;
	const collator = new Intl.Collator(undefined, { numeric: true });
	const compare =
		columns[column]?.kind === 'number'
			? compareNumbers
			: (one: string, other: string) => collator.compare(one, other);

	// what is compared is written once for each row, and not at every comparison
	const keys = new Map<number, string | undefined>(
		places.map((place) => {
			const cell = rows[place]?.[column];

			return [place, isNone(cell) ? undefined : textOf(cell)];
		}),
	);

	return places.toSorted((first, second) => {
		const one = keys.get(first);
		const other = keys.get(second);

		if (one === undefined || other === undefined)
			return Number(one === undefined) - Number(other === undefined);

		const order = compare(one, other);

		return isDescending ? -order : order;
	});
};

/** The ways a piece of a result is copied. */
export type CopyAs = 'csv' | 'insert' | 'json' | 'tsv';

/**
 * A text that a sheet would take for a formula, told to be only a text. A number with its
 * sign is left as it is, and so is a telephone.
 */
const unsaid = (cell: DbCell | undefined) => {
	const text = textOf(cell);

	return typeof cell !== 'number' && /^(?:[\t\r=@]|[+-].*[!(|])/su.test(text)
		? `'${text}`
		: text;
};

const csvCell = (cell: DbCell | undefined) => {
	const text = unsaid(cell);

	return /[\n\r",;]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

/** A value for a sheet: what would break its cells is a space. */
const tsvCell = (cell: DbCell | undefined) =>
	unsaid(cell).replaceAll(/[\t\n\r]+/gu, ' ');

const jsonCell = (
	cell: DbCell | undefined,
	kind: DbColumn['kind'],
): unknown => {
	if (cell === null || cell === undefined) return null;

	const text = textOf(cell);

	if (kind === 'json' && !isCut(cell)) {
		try {
			return JSON.parse(text) as unknown;
		} catch {
			return text;
		}
	}

	return typeof cell === 'object' ? text : cell;
};

/** The engines that have no word for yes and no: a bit is a number in them. */
const BITS: ReadonlySet<DbEngine | undefined> = new Set([
	'iris',
	'jdbc',
	'odbc',
	'sqlserver',
]);

/** Bytes as the statements of an engine write them. */
const sqlBytes = (hex: string, engine: DbEngine | undefined) => {
	if (engine === 'sqlserver' || engine === 'mysql') return `0x${hex}`;
	if (engine === 'postgres') return `'\\x${hex}'`;

	return `X'${hex}'`;
};

/**
 * A value as a statement of an engine writes it.
 *
 * @param cell - the value
 * @param kind - what its column holds
 * @param engine - the engine
 *
 * @returns its text, in quotes when it needs them
 */
export const sqlCell = (
	cell: DbCell | undefined,
	kind: DbColumn['kind'],
	engine: DbEngine | undefined,
) => {
	if (cell === null || cell === undefined) return 'NULL';
	if (typeof cell === 'number') return String(cell);
	if (typeof cell === 'boolean') {
		if (BITS.has(engine)) return cell ? '1' : '0';

		return cell ? 'TRUE' : 'FALSE';
	}
	if (typeof cell === 'object' && 'hex' in cell)
		return sqlBytes(cell.hex, engine);

	const text = textOf(cell);

	if (kind === 'number' && /^-?\d+(?:\.\d+)?$/u.test(text)) return text;

	// in MySQL a backslash takes the next letter with it
	const whole = engine === 'mysql' ? text.replaceAll('\\', '\\\\') : text;

	return `'${whole.replaceAll("'", "''")}'`;
};

/**
 * A piece of a result as a text.
 *
 * @param as - how it is written
 * @param columns - its columns
 * @param rows - its rows, with only those columns
 * @param table - the table of the statements that would insert it, with its quotes
 * @param quote - puts a name in the quotes of its engine
 * @param engine - the engine the statements are for: each writes a yes, some bytes and a
 *   backslash in its own way
 *
 * @returns the text
 */
export const written = (
	as: CopyAs,
	columns: readonly DbColumn[],
	rows: ReadonlyArray<readonly (DbCell | undefined)[]>,
	table = 'table_name',
	quote: (name: string) => string = (name) => `"${name}"`,
	engine?: DbEngine,
): string => {
	if (as === 'json')
		return JSON.stringify(
			rows.map((row) =>
				Object.fromEntries(
					columns.map(({ kind, name }, index) => [
						name,
						jsonCell(row[index], kind),
					]),
				),
			),
			null,
			2,
		);
	if (as === 'insert') {
		const names = columns.map(({ name }) => quote(name)).join(', ');

		return rows
			.map(
				(row) =>
					`INSERT INTO ${table} (${names}) VALUES (${columns
						.map(({ kind }, index) =>
							sqlCell(row[index], kind, engine),
						)
						.join(', ')});`,
			)
			.join('\n');
	}

	const cell = as === 'csv' ? csvCell : tsvCell;
	const lines = rows.map((row) =>
		columns
			.map((_, index) => cell(row[index]))
			.join(as === 'csv' ? ',' : '\t'),
	);

	// one value is copied as it is, with no title
	if (as === 'tsv' && rows.length === 1 && columns.length === 1)
		return textOf(rows[0]![0]);

	return [
		columns.map(({ name }) => cell(name)).join(as === 'csv' ? ',' : '\t'),
		...lines,
	].join('\n');
};

/**
 * How wide each column is at first, in letters: what its first rows need, within reason.
 *
 * @param columns - the columns
 * @param rows - the rows
 *
 * @returns the widths
 */
export const widthsOf = (
	columns: readonly DbColumn[],
	rows: readonly DbCell[][],
) =>
	columns.map(({ name, type }, column) => {
		let width = Math.max(name.length + 3, Math.min(type.length, 16));

		for (const row of rows.slice(0, 100))
			width = Math.max(width, textOf(row[column]).length);

		return Math.min(42, Math.max(6, width));
	});

/**
 * A value to be read whole: JSON with its lines, anything else as it is.
 *
 * @param cell - the value
 *
 * @returns its text, and whether it is JSON
 */
export const toRead = (cell: DbCell | undefined) => {
	const text = textOf(cell);

	if (/^\s*[[{]/u.test(text) && !isCut(cell)) {
		try {
			return {
				isJson: true,
				text: JSON.stringify(JSON.parse(text), null, 2),
			};
		} catch {
			// it only looks like it
		}
	}

	return { isJson: false, text };
};
