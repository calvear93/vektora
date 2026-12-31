import { useAtom } from 'jotai';
import { useMemo } from 'react';
import {
	type ColumnLook,
	columnKeys,
	type CsvLook,
	csvLooksAtom,
	USUAL_LOOK,
} from './csv-look.store.ts';
import { columnFacts } from './csv.arrange.ts';
import { type ColumnFacts } from './csv.kinds.ts';
import {
	type CsvSource,
	irregularLines,
	lineCount,
	readSource,
	valueAt,
	valuesOf,
	widthOf,
} from './csv.source.ts';

/** How wide a column may be on its own, in letters. */
const NARROWEST = 6;
const WIDEST = 42;

/**
 * How many rows tell how wide the columns are, from the first to the last of them: a long
 * file is not read twice for it.
 */
const MEASURED = 300;

/** What is asked of each column once: it is worked out the first time. */
const createFacts = (source: CsvSource, first: number) => {
	const known = new Map<number, ColumnFacts>();

	return (column: number) => {
		let facts = known.get(column);

		if (!facts) {
			facts = columnFacts(source, column, first);
			known.set(column, facts);
		}

		return facts;
	};
};

/** A column of the table, with what the person said of it. */
export interface CsvColumn {
	index: number;
	/** What it is remembered by. */
	key: string;
	look: ColumnLook;
	title: string;
	/** How wide it is on its own, in letters. */
	letters: number;
}

/**
 * The columns of a table: what they are remembered by, and how wide each is on its own.
 *
 * @param source - the text
 * @param hasTitles - whether its first row names them
 *
 * @returns the keys, the widths in letters and the titles
 */
export const readColumns = (source: CsvSource, hasTitles: boolean) => {
	const count = lineCount(source);
	let wide = 0;

	for (let line = 0; line < count; line += 1)
		wide = Math.max(wide, widthOf(source, line));

	const titles = Array.from({ length: wide }, (_, column) =>
		hasTitles && count > 0 ? valueAt(source, 0, column).trim() : '',
	);
	const first = hasTitles ? 1 : 0;
	const step = Math.max(1, (count - 1 - first) / (MEASURED - 1));
	const letters = titles.map((title) => title.length + 3);

	for (let at = first; Math.round(at) < count; at += step)
		for (const [column, value] of valuesOf(
			source,
			Math.round(at),
		).entries())
			letters[column] = Math.max(letters[column], value.length);

	return {
		keys: columnKeys(titles),
		letters: letters.map((width) =>
			Math.min(WIDEST, Math.max(NARROWEST, width)),
		),
		titles,
	};
};

/**
 * A CSV as a table: its fields, its columns, and what the person said of them.
 *
 * @param path - the file: what is said of it is remembered
 * @param text - what it holds
 * @param isTruncated - whether its end was not read: half a row is not told
 *
 * @returns the table, and what changes how it is read
 */
export const useCsvTable = (
	path: string,
	text: string,
	isTruncated: boolean,
) => {
	const [looks, keepLook] = useAtom(csvLooksAtom);
	const look = looks.get(path) ?? USUAL_LOOK;
	const { hasTitles, separator } = look;
	const source = useMemo(
		() =>
			readSource(
				isTruncated ? text.slice(0, text.lastIndexOf('\n') + 1) : text,
				separator,
			),
		[isTruncated, separator, text],
	);
	const first = hasTitles ? 1 : 0;
	const { keys, letters, titles } = useMemo(
		() => readColumns(source, hasTitles),
		[hasTitles, source],
	);
	const found = useMemo(() => createFacts(source, first), [first, source]);
	const odd = useMemo(() => irregularLines(source), [source]);
	const columns = useMemo(
		() =>
			titles.map((title, index): CsvColumn => ({
				index,
				key: keys[index],
				letters: letters[index],
				look: look.columns[keys[index]] ?? {},
				title,
			})),
		[keys, letters, look.columns, titles],
	);
	const factsOf = useMemo(
		() =>
			(index: number): ColumnFacts => {
				const said = columns[index]?.look ?? {};
				const facts = found(index);

				return {
					date: said.date ?? facts.date,
					isAmbiguous: facts.isAmbiguous && !said.date,
					kind: said.kind ?? facts.kind,
					number: said.number ?? facts.number,
				};
			},
		[columns, found],
	);
	const setLook = (change: Partial<CsvLook>) =>
		keepLook(path, { ...look, ...change });

	return {
		columns,
		factsOf,
		/** The first line that is a row. */
		first,
		look,
		odd,
		setLook,
		source,
		setColumn: (key: string, change: Partial<ColumnLook>) =>
			setLook({
				columns: {
					...look.columns,
					[key]: { ...look.columns[key], ...change },
				},
			}),
	};
};

export type CsvTable = ReturnType<typeof useCsvTable>;
