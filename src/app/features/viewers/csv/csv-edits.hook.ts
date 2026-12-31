import { type CsvTable } from './csv-table.hook.ts';
import { type CsvLook } from './csv-look.store.ts';
import { type Arrangement } from './csv.arrange.ts';
import { pasteBlock, type PastePlace } from './csv.copy.ts';
import {
	type CellValue,
	changeSeparator,
	duplicateLines,
	insertColumn,
	insertLines,
	moveColumn,
	moveLines,
	removeColumns,
	removeLines,
	setValues,
	type TextChange,
} from './csv.edit.ts';
import { type CsvHistory, type CsvTurn } from './csv.history.ts';
import {
	type CsvSource,
	lineCount,
	readSource,
	valueAt,
} from './csv.source.ts';

/** The order the rows are left in after a change: they do not jump as they are written. */
export interface CarriedOrder {
	asked: Arrangement;
	lines: number[];
	text: string;
}

export interface CsvEditsOptions {
	asked: Arrangement;
	history: CsvHistory;
	/** The lines on show, in their order. */
	lines: readonly number[];
	table: CsvTable;
	/** What the file holds now: what the table was read from may be from a moment ago. */
	text: string;
	onCarry: (order: CarriedOrder) => void;
	/** Tells where each column went; nothing for one that is gone. */
	onColumns: (moved: (column: number) => number | undefined) => void;
	/** Not there when the file can only be read. */
	onChange?: (text: string) => void;
}

interface ChangeOptions {
	hasOtherColumns?: boolean;
	/** How the file is read from now on. */
	look?: CsvLook;
	/** Where each line on show goes; without it, the rows are put in order again. */
	order?: (lines: readonly number[]) => number[];
}

/**
 * What changes a table: each writes over its part of the text and nothing else, and can be
 * taken back.
 *
 * @param options - the table, its text, and who is told
 *
 * @returns the changes a person makes
 */
export const useCsvEdits = ({
	asked,
	history,
	lines,
	onCarry,
	onChange,
	onColumns,
	table,
	text,
}: CsvEditsOptions) => {
	const { first, look, setColumn, setLook } = table;

	const change = (
		make: (source: CsvSource) => TextChange[],
		{ hasOtherColumns, look: next, order }: ChangeOptions = {},
	) => {
		if (!onChange) return false;

		const source =
			table.source.text === text
				? table.source
				: readSource(text, look.separator);
		const changes = make(source);

		if (changes.length === 0) return false;

		const kept = order ? order(lines) : [...lines];
		const written = history.push(text, {
			changes,
			hasOtherColumns,
			hasSameRows:
				next === undefined &&
				kept.length === lines.length &&
				kept.every((line, index) => line === lines[index]),
			looks: next && [look, next],
		});

		if (source === table.source && !next)
			onCarry({ asked, lines: kept, text: written });
		if (next) setLook(next);
		onChange(written);

		return true;
	};

	const turn = (done: CsvTurn | undefined) => {
		if (!done || !onChange) return;

		if (done.hasSameRows)
			onCarry({ asked, lines: [...lines], text: done.text });
		if (done.hasOtherColumns) onColumns(() => undefined);
		if (done.look) setLook(done.look);
		onChange(done.text);
	};

	/** What makes room in the order for some new lines, beside one that is on show. */
	const making =
		(at: number, count: number, beside: number, isAfter: boolean) =>
		(now: readonly number[]) => {
			const moved = now.map((line) => (line >= at ? line + count : line));
			const place = now.indexOf(beside);

			return moved.toSpliced(
				place === -1 ? moved.length : place + Number(isAfter),
				0,
				...Array.from({ length: count }, (_, index) => at + index),
			);
		};

	const width = table.columns.length;
	const blank = () => Array.from({ length: width }, () => '');

	return {
		addRow: () => {
			const at = lineCount(table.source);

			return change((source) => insertLines(source, at, [blank()]), {
				order: (now) => [...now, at],
			});
		},
		clear: (rows: readonly number[], columns: readonly number[]) =>
			change((source) =>
				setValues(
					source,
					rows.flatMap((line) =>
						columns.map((column) => ({ column, line, value: '' })),
					),
				),
			),
		convertSeparator: (separator: string) =>
			change((source) => changeSeparator(source, separator), {
				look: { ...look, separator },
			}),
		duplicateRows: (from: number, to: number) =>
			change((source) => duplicateLines(source, from, to), {
				order: making(to + 1, to - from + 1, to, true),
			}),
		fill: (rows: readonly number[], columns: readonly number[]) =>
			change((source) =>
				setValues(
					source,
					rows.slice(1).flatMap((line) =>
						columns.map((column) => ({
							column,
							line,
							value: valueAt(source, rows[0], column),
						})),
					),
				),
			),
		insertColumn: (at: number) => {
			onColumns((column) => (column >= at ? column + 1 : column));

			return change((source) => insertColumn(source, at, () => ''), {
				hasOtherColumns: true,
			});
		},
		insertRow: (line: number, isAfter: boolean) => {
			const at = line + Number(isAfter);

			return change((source) => insertLines(source, at, [blank()]), {
				order: making(at, 1, line, isAfter),
			});
		},
		moveColumn: (from: number, to: number) => {
			onColumns((column) => {
				if (column === from) return to;
				if (from < to)
					return column > from && column <= to ? column - 1 : column;

				return column >= to && column < from ? column + 1 : column;
			});

			return change((source) => moveColumn(source, from, to), {
				hasOtherColumns: true,
			});
		},
		moveRows: (from: number, to: number, step: -1 | 1) =>
			(step === -1 && from <= first) ||
			change((source) => moveLines(source, from, to, step), {
				order: (now) => [...now],
			}),
		paste: (block: ReadonlyArray<readonly string[]>, place: PastePlace) => {
			const count = lineCount(table.source);
			let told = { columns: 0, left: 0, rows: 0 };

			change(
				(source) => {
					const { changes, ...rest } = pasteBlock(
						source,
						block,
						place,
					);

					told = rest;

					return changes;
				},
				{
					order: (now) => [
						...now,
						...Array.from(
							{
								length: Math.max(
									0,
									told.rows - place.lines.length,
								),
							},
							(_, index) => count + index,
						),
					],
				},
			);

			return told;
		},
		removeColumns: (columns: readonly number[]) => {
			onColumns((column) =>
				columns.includes(column)
					? undefined
					: column - columns.filter((gone) => gone < column).length,
			);

			return change((source) => removeColumns(source, columns), {
				hasOtherColumns: true,
			});
		},
		removeRows: (gone: readonly number[]) => {
			const taken = new Set(gone);
			const sorted = gone.toSorted((one, other) => one - other);

			return change((source) => removeLines(source, gone), {
				order: (now) => {
					// how many went before each line, with no search for each
					let before = 0;
					const places = new Map(
						now
							.filter((line) => !taken.has(line))
							.toSorted((one, other) => one - other)
							.map((line) => {
								while (sorted[before] < line) before += 1;

								return [line, line - before] as const;
							}),
					);

					return now.flatMap((line) => places.get(line) ?? []);
				},
			});
		},
		rename: (column: number, title: string) => {
			const { key, look: said } = table.columns[column];

			// what was said of it goes on being of it
			if (title && Object.keys(said).length > 0) setColumn(title, said);

			return key === title
				? false
				: change((source) =>
						setValues(source, [{ column, line: 0, value: title }]),
					);
		},
		redo: () => turn(history.redo(text)),
		setCells: (cells: readonly CellValue[], next?: CsvLook) =>
			change((source) => setValues(source, cells), { look: next }),
		/** How many lines a change of separator writes again. */
		tellSeparator: (separator: string) =>
			changeSeparator(table.source, separator).length,
		undo: () => turn(history.undo(text)),
	};
};

export type CsvEdits = ReturnType<typeof useCsvEdits>;
