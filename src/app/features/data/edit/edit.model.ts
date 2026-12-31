import {
	type DbCell,
	type DbColumn,
	type DbConnection,
	type DbField,
	type DbRowChange,
	type DbStep,
} from '../../../ipc/ipc.model.ts';
import { textOf } from '../cells.model.ts';
import { type Source, type SourceColumn } from '../query/source.model.ts';
import { type ResultSet, type Run } from '../run.model.ts';

/** The values of a row by the place of their column; one that is not here was not said. */
export type RowValues = Readonly<Record<number, DbCell>>;

/** What a person changed of the rows of a result, and nobody saved yet. */
export interface RowEdits {
	/** The rows that are new. They come after the ones of the result. */
	added: readonly RowValues[];
	/** The values that are others, by the place of their row. */
	changed: Readonly<Record<number, RowValues>>;
	/** The rows that go away, by their place. */
	removed: readonly number[];
}

export const NO_EDITS: RowEdits = { added: [], changed: {}, removed: [] };

/** Why the rows of a result cannot be changed. */
export type WhyNot = 'engine' | 'irisWeb' | 'key' | 'many' | 'readOnly' | 'table';

/** What is known of a result whose rows can be changed. */
export interface Editable {
	/** The columns that are ones of the table, by their place in the result. */
	columns: ReadonlyArray<SourceColumn | undefined>;
	path: DbStep[];
}

const ENGINES_EDITED = new Set(['iris', 'mysql', 'postgres', 'sqlite', 'sqlserver']);

/**
 * Whether the rows of a result can be changed: only when each one is known to be a row of
 * one table, that its whole key finds.
 *
 * @param connection - where it came from
 * @param run - what was run
 * @param source - the table the rows are of, when it is known
 *
 * @returns what is needed to change them, or why they cannot be
 */
export const editableOf = (
	connection: Pick<DbConnection, 'driver' | 'engine' | 'readOnly'>,
	run: Run,
	source: Source | undefined,
): Editable | WhyNot => {
	const { driver, engine, readOnly } = connection;

	if (!ENGINES_EDITED.has(engine)) return 'engine';
	if (readOnly) return 'readOnly';
	// by its web server each statement is on its own: nothing could be taken back
	if (engine === 'iris' && driver !== 'jdbc') return 'irisWeb';
	// after they are saved it is run again, and the rest would be as well
	if (run.statements.length !== 1 || run.results.length !== 1) return 'many';
	if (!source?.table) return 'table';

	const { keys, path } = source.table;
	const names = source.columns.map((column) => column?.name);
	const isOnce = (name: string) =>
		names.indexOf(name) === names.lastIndexOf(name);

	if (
		keys.length === 0 ||
		!keys.every((key) => names.includes(key) && isOnce(key))
	)
		return 'key';

	return {
		// one that is there twice could be given two values
		columns: source.columns.map((column) =>
			column && isOnce(column.name) ? column : undefined,
		),
		path,
	};
};

/** Whether a value is one to be written over: not something binary, nor only a part. */
export const canEditCell = (
	{ columns }: Editable,
	{ kind }: DbColumn,
	column: number,
	cell: DbCell | undefined,
) =>
	columns[column] !== undefined &&
	kind !== 'binary' &&
	(typeof cell !== 'object' || cell === null);

/** How many rows are not as they were. */
export const countEdits = ({ added, changed, removed }: RowEdits) =>
	added.length +
	removed.length +
	Object.keys(changed).filter((row) => !removed.includes(Number(row))).length;

/**
 * The rows with what was changed of them, and the new ones after.
 *
 * @param rows - the rows of the result
 * @param edits - what was changed
 * @param width - how many columns it has
 *
 * @returns the rows as they would be
 */
export const withEdits = (
	rows: DbCell[][],
	{ added, changed }: RowEdits,
	width: number,
): Array<Array<DbCell | undefined>> => {
	const places = Object.entries(changed);

	if (places.length === 0 && added.length === 0) return rows;

	const all: Array<Array<DbCell | undefined>> = [...rows];

	for (const [row, values] of places)
		all[Number(row)] = rows[Number(row)]!.map((cell, column) =>
			column in values ? values[column] : cell,
		);

	return [
		...all,
		...added.map((values) =>
			Array.from({ length: width }, (_, column) => values[column]),
		),
	];
};

const without = <Value>(
	record: Readonly<Record<number, Value>>,
	key: number,
): Record<number, Value> => {
	const { [key]: _gone, ...rest } = record;

	return rest;
};

/**
 * Puts a value in a row. The one it had is not a change.
 *
 * @param edits - what was changed until now
 * @param rows - the rows of the result
 * @param place - the row, that may be a new one, and the column
 * @param place.column - the column
 * @param place.row - the row
 * @param value - what it is to have
 *
 * @returns the changes
 */
export const setCell = (
	edits: RowEdits,
	rows: ReadonlyArray<readonly DbCell[]>,
	{ column, row }: { column: number; row: number },
	value: DbCell,
): RowEdits => {
	if (row >= rows.length)
		return {
			...edits,
			added: edits.added.with(row - rows.length, {
				...edits.added[row - rows.length],
				[column]: value,
			}),
		};

	const before = rows[row]![column];
	const isSame =
		(before === null) === (value === null) &&
		textOf(before) === textOf(value);
	const values = isSame
		? without(edits.changed[row] ?? {}, column)
		: { ...edits.changed[row], [column]: value };

	return {
		...edits,
		changed:
			Object.keys(values).length === 0
				? without(edits.changed, row)
				: { ...edits.changed, [row]: values },
	};
};

/** Marks a row to go away, or not any more. A new one is only let go. */
export const toggleRemoved = (
	edits: RowEdits,
	count: number,
	row: number,
): RowEdits => {
	if (row >= count)
		return { ...edits, added: edits.added.toSpliced(row - count, 1) };

	return {
		...edits,
		removed: edits.removed.includes(row)
			? edits.removed.filter((one) => one !== row)
			: [...edits.removed, row],
	};
};

/** Leaves a row as the server gave it. */
export const revertRow = (
	edits: RowEdits,
	count: number,
	row: number,
): RowEdits =>
	row >= count
		? toggleRemoved(edits, count, row)
		: {
				...edits,
				changed: without(edits.changed, row),
				removed: edits.removed.filter((one) => one !== row),
			};

/**
 * What a copy of a row begins with: all but its key, that is of only one row.
 *
 * @param editable - what is known of the table
 * @param row - the row that is copied
 *
 * @returns its values; nothing when one of them is not whole here
 */
export const copyOfRow = (
	{ columns }: Editable,
	row: ReadonlyArray<DbCell | undefined>,
): RowValues | undefined => {
	const own = columns.flatMap((column, place) =>
		column && !column.isKey ? [place] : [],
	);

	if (own.some((place) => typeof row[place] === 'object' && row[place]))
		return undefined;

	return Object.fromEntries(
		own.flatMap((place) => {
			const cell = row[place];

			return cell === undefined ? [] : [[place, cell]];
		}),
	);
};

const YES = new Set(['1', 't', 'true', 'yes', 'sí', 'si']);
const NO = new Set(['0', 'f', 'false', 'no']);
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/iu;

/**
 * The value that a text is in a column.
 *
 * @param text - what was written
 * @param kind - what the column holds
 *
 * @returns the value; nothing when it is not one of that kind
 */
export const readCell = (
	text: string,
	kind: DbColumn['kind'],
): DbCell | undefined => {
	if (kind === 'text' || kind === 'null') return text;

	const word = text.trim();

	// in a text it is one with no letters; anywhere else there is no such value
	if (word === '') return null;
	if (kind === 'bool') {
		if (YES.has(word.toLowerCase())) return true;

		return NO.has(word.toLowerCase()) ? false : undefined;
	}
	if (kind === 'number') {
		if (/^-?(?:0|[1-9]\d*)$/u.test(word) && Number.isSafeInteger(Number(word)))
			return Number(word);

		return NUMBER.test(word) || /^(?:[+-]?infinity|nan)$/iu.test(word)
			? word
			: undefined;
	}

	return text;
};

/**
 * What the core is asked to change.
 *
 * @param editable - what is known of the table
 * @param result - the rows as they came
 * @param edits - what was changed of them
 *
 * @returns the changes, and the row on show that each one is of
 */
export const changesOf = (
	{ columns }: Editable,
	result: Pick<ResultSet, 'columns' | 'rows'>,
	{ added, changed, removed }: RowEdits,
): { changes: DbRowChange[]; places: number[] } => {
	const field = (column: number, value: DbCell): DbField => ({
		column: columns[column]!.name,
		kind: result.columns[column]!.kind,
		value,
	});
	const fieldsOf = (row: readonly DbCell[], isOne: (column: number) => boolean) =>
		columns.flatMap((column, place) => {
			const cell = row[place];

			return column && cell !== undefined && isOne(place)
				? [field(place, cell)]
				: [];
		});
	const keyOf = (row: readonly DbCell[]) =>
		fieldsOf(row, (column) => columns[column]!.isKey);
	const valuesOf = (values: RowValues) =>
		Object.entries(values).map(([column, value]) =>
			field(Number(column), value),
		);
	const all: Array<{ change: DbRowChange; place: number }> = [
		...removed.map((place) => {
			const row = result.rows[place]!;

			return {
				place,
				change: {
					// what is not whole here cannot be compared with what there is
					before: fieldsOf(
						row,
						(column) =>
							typeof row[column] !== 'object' ||
							row[column] === null,
					),
					key: keyOf(row),
					type: 'delete' as const,
				},
			};
		}),
		...Object.entries(changed)
			.map(([row, values]) => ({ place: Number(row), values }))
			.filter(({ place }) => !removed.includes(place))
			.map(({ place, values }) => {
				const row = result.rows[place]!;

				return {
					place,
					change: {
						after: valuesOf(values),
						before: fieldsOf(row, (column) => column in values),
						key: keyOf(row),
						type: 'update' as const,
					},
				};
			}),
		...added.map((values, index) => ({
			place: result.rows.length + index,
			change: { type: 'insert' as const, values: valuesOf(values) },
		})),
	];

	return {
		changes: all.map(({ change }) => change),
		places: all.map(({ place }) => place),
	};
};
