import { fold, hasWords, searchWords } from '#libs/ui-core';
import { type ColumnFacts, findFacts, orderValue } from './csv.kinds.ts';
import { type CsvSource, lineCount, valueAt } from './csv.source.ts';

/** The column the rows are sorted by. */
export interface CsvSort {
	column: number;
	isDescending: boolean;
}

/** What a value may be asked for. */
export const FILTER_TESTS = [
	'contains',
	'lacks',
	'is',
	'isNot',
	'starts',
	'ends',
	'over',
	'under',
	'empty',
	'filled',
] as const;

export type FilterTest = (typeof FILTER_TESTS)[number];

/** What the rows on show say in a column: some values, or what a test asks for. */
export type CsvFilter =
	| { kind: 'test'; test: FilterTest; value: string }
	| { kind: 'values'; values: readonly string[] };

export type CsvFilters = Readonly<Record<number, CsvFilter>>;

/** How many values tell what a column holds: the ones of a long file are looked at here and there. */
const LOOKED_AT = 1500;

/**
 * What a column holds, by its values.
 *
 * @param source - the CSV
 * @param column - the column
 * @param first - its first line with a value: the titles are not one
 *
 * @returns what it holds, and how it is written
 */
export const columnFacts = (
	source: CsvSource,
	column: number,
	first: number,
) => {
	const count = lineCount(source);
	const step = Math.max(1, Math.floor((count - first) / LOOKED_AT));
	const values: string[] = [];

	for (let line = first; line < count; line += step)
		values.push(valueAt(source, line, column));

	return findFacts(values);
};

/** Compares two texts as a person sorts them: `file 2` before `file 10`. */
const collator = new Intl.Collator(undefined, {
	numeric: true,
	sensitivity: 'base',
});

/** Whether a value passes a filter: what is over and under is told by what the column holds. */
const passes = (filter: CsvFilter, facts: ColumnFacts) => {
	if (filter.kind === 'values') {
		const taken = new Set(filter.values);

		return (value: string) => taken.has(value);
	}

	const wanted = fold(filter.value.trim());
	const limit = orderValue(filter.value, facts);
	const against = (value: string) => {
		const order = orderValue(value, facts);

		if (!value.trim()) return Number.NaN;

		return Number.isNaN(limit)
			? collator.compare(value.trim(), filter.value.trim())
			: order - limit;
	};
	const same = (value: string) =>
		Number.isNaN(limit)
			? fold(value.trim()) === wanted
			: orderValue(value, facts) === limit;
	const tests: Record<FilterTest, (value: string) => boolean> = {
		contains: (value) => fold(value).includes(wanted),
		empty: (value) => !value.trim(),
		ends: (value) => fold(value.trim()).endsWith(wanted),
		filled: (value) => Boolean(value.trim()),
		is: same,
		isNot: (value) => !same(value),
		lacks: (value) => !fold(value).includes(wanted),
		over: (value) => against(value) > 0,
		starts: (value) => fold(value.trim()).startsWith(wanted),
		under: (value) => against(value) < 0,
	};

	return tests[filter.test];
};

/** What is asked of the rows. */
export interface Arrangement {
	filters: CsvFilters;
	/** What is searched, accents and case aside. */
	search: string;
	sort: CsvSort | undefined;
}

/**
 * The lines to show: the ones that pass every filter and have every word searched, in the
 * order asked for. What is not of the kind of its column goes after what is, and an empty
 * cell goes last either way.
 *
 * @param source - the CSV
 * @param first - the first line that is a row: the titles are not one
 * @param asked - what is asked of them
 * @param factsOf - what is known of a column
 *
 * @returns the lines, by their place in the file
 */
export const arrangeLines = (
	source: CsvSource,
	first: number,
	{ filters, search, sort }: Arrangement,
	factsOf: (column: number) => ColumnFacts,
): number[] => {
	const words = searchWords(search);
	const tests = Object.entries(filters).map(([column, filter]) => ({
		column: Number(column),
		pass: passes(filter, factsOf(Number(column))),
	}));
	const count = lineCount(source);
	const lines: number[] = [];

	for (let line = first; line < count; line += 1) {
		if (
			tests.some(
				({ column, pass }) => !pass(valueAt(source, line, column)),
			)
		)
			continue;
		if (
			words.length > 0 &&
			!hasWords(
				fold(
					source.text.slice(
						source.starts[source.lines[line]],
						source.ends[source.lines[line + 1] - 1],
					),
				),
				words,
			)
		)
			continue;

		lines.push(line);
	}

	if (!sort) return lines;

	const { column, isDescending } = sort;
	const facts = factsOf(column);
	// read once: a sort asks for each many times
	const keys = lines.map((line) => {
		const text = valueAt(source, line, column).trim();
		const order = orderValue(text, facts);

		return {
			line,
			order,
			rank: text === '' ? 2 : Number.isNaN(order) ? 1 : 0,
			text,
		};
	});
	const way = isDescending ? -1 : 1;

	return keys
		.toSorted(
			(one, other) =>
				one.rank - other.rank ||
				(one.rank === 0
					? way * (one.order - other.order)
					: way * collator.compare(one.text, other.text)) ||
				one.line - other.line,
		)
		.map(({ line }) => line);
};

/** A value of a column, and how many rows have it. */
export interface ValueCount {
	count: number;
	value: string;
}

/**
 * The different values of a column, the ones more rows have first.
 *
 * @param source - the CSV
 * @param lines - the lines to look at
 * @param column - the column
 *
 * @returns the values
 */
export const countValues = (
	source: CsvSource,
	lines: readonly number[],
	column: number,
): ValueCount[] => {
	const counts = new Map<string, number>();

	for (const line of lines) {
		const value = valueAt(source, line, column);

		counts.set(value, (counts.get(value) ?? 0) + 1);
	}

	return [...counts]
		.map(([value, count]) => ({ count, value }))
		.toSorted(
			(one, other) =>
				other.count - one.count ||
				collator.compare(one.value, other.value),
		);
};

/** What a column has, told at a glance. */
export interface ColumnSummary {
	/** How many different values, the empty ones aside. */
	distinct: number;
	empty: number;
	/** How many are not of what the column holds. */
	odd: number;
	rows: number;
	/** The least and the most, as they are written. */
	max?: string;
	min?: string;
	/** Of a column of numbers alone. */
	mean?: number;
	sum?: number;
}

/**
 * What a column has.
 *
 * @param source - the CSV
 * @param lines - the lines to look at
 * @param column - the column
 * @param facts - what is known of it
 *
 * @returns its summary
 */
export const summarize = (
	source: CsvSource,
	lines: readonly number[],
	column: number,
	facts: ColumnFacts,
): ColumnSummary => {
	const different = new Set<string>();
	const isOrdered = facts.kind !== 'text';
	let empty = 0;
	let odd = 0;
	let sum = 0;
	let least: { order: number; text: string } | undefined;
	let most: { order: number; text: string } | undefined;

	for (const line of lines) {
		const text = valueAt(source, line, column).trim();

		if (!text) {
			empty += 1;
			continue;
		}

		different.add(text);
		if (!isOrdered) continue;

		const order = orderValue(text, facts);

		if (Number.isNaN(order)) {
			odd += 1;
			continue;
		}

		sum += order;
		if (!least || order < least.order) least = { order, text };
		if (!most || order > most.order) most = { order, text };
	}

	const told = lines.length - empty - odd;

	return {
		distinct: different.size,
		empty,
		max: most?.text,
		min: least?.text,
		odd,
		rows: lines.length,
		...(facts.kind === 'number' && told > 0 && { mean: sum / told, sum }),
	};
};

/**
 * What a press on the title of a column sorts by: up, then down, then as the file is.
 *
 * @param sort - the order now
 * @param column - the column pressed
 *
 * @returns the next order
 */
export const nextSort = (
	sort: CsvSort | undefined,
	column: number,
): CsvSort | undefined => {
	if (sort?.column !== column) return { column, isDescending: false };

	return sort.isDescending ? undefined : { column, isDescending: true };
};
