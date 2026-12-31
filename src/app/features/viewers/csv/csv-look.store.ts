import { atom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import {
	type CsvKind,
	DATE_READINGS,
	DATE_SHAPES,
	type DateReading,
	type DateShape,
	type NumberReading,
} from './csv.kinds.ts';

/** What the person said of a column: what is not said is found in it. */
export interface ColumnLook {
	date?: DateReading;
	isHidden?: boolean;
	isPinned?: boolean;
	kind?: CsvKind;
	number?: NumberReading;
	/** How its dates are shown: as they are written, when not said. */
	shape?: DateShape;
}

/** How the person reads a file. */
export interface CsvLook {
	/** By the name of the column (`columnKeys`). */
	columns: Readonly<Record<string, ColumnLook>>;
	/** Whether its first line has the titles. */
	hasTitles: boolean;
	/** What separates its fields; found in it when not said. */
	separator?: string;
}

export const USUAL_LOOK: CsvLook = { columns: {}, hasTitles: true };

/** How many files are remembered: past it, the one looked at longest ago is forgotten. */
const KEPT = 100;

const KINDS: readonly CsvKind[] = ['boolean', 'date', 'number', 'text'];

const oneOf = <T>(value: unknown, all: readonly T[]) =>
	all.includes(value as T) ? (value as T) : undefined;

const readNumber = (value: unknown): NumberReading | undefined => {
	const { decimal, thousands } = (value ?? {}) as Partial<NumberReading>;

	return (decimal === ',' || decimal === '.') &&
		['', "'", ' ', ',', '.'].includes(thousands as string) &&
		thousands !== decimal
		? { decimal, thousands: thousands! }
		: undefined;
};

const readColumn = (value: unknown): ColumnLook => {
	const column = (value ?? {}) as Record<string, unknown>;

	return {
		date: oneOf(column.date, DATE_READINGS),
		isHidden: column.isHidden === true || undefined,
		isPinned: column.isPinned === true || undefined,
		kind: oneOf(column.kind, KINDS),
		number: readNumber(column.number),
		shape: oneOf(column.shape, DATE_SHAPES),
	};
};

/**
 * Reads what was kept of the files, trusting nothing of it.
 *
 * @param value - what was kept
 *
 * @returns how each file is read, the last one looked at first
 */
export const readLooks = (value: unknown): Array<[string, CsvLook]> =>
	(Array.isArray(value) ? value : [])
		.slice(0, KEPT)
		.flatMap((entry: unknown): Array<[string, CsvLook]> => {
			if (!Array.isArray(entry) || typeof entry[0] !== 'string')
				return [];

			const look = (entry[1] ?? {}) as Partial<CsvLook>;

			return [
				[
					entry[0],
					{
						columns: Object.fromEntries(
							Object.entries(look.columns ?? {}).map(
								([name, column]) => [name, readColumn(column)],
							),
						),
						hasTitles: look.hasTitles !== false,
						separator:
							typeof look.separator === 'string' &&
							look.separator.length === 1
								? look.separator
								: undefined,
					},
				],
			];
		});

const keptAtom = atomWithStorage<unknown>('vektora.csv-looks', []);

/** How the person reads each CSV, by its path; remembered between runs. */
export const csvLooksAtom = atom(
	(get) => new Map(readLooks(get(keptAtom))),
	(get, set, path: string, look: CsvLook) =>
		set(
			keptAtom,
			[
				[path, look] as const,
				...readLooks(get(keptAtom)).filter(([other]) => other !== path),
			].slice(0, KEPT),
		),
);

/**
 * What each column is remembered by: its title, or its place when it has none of its own.
 *
 * @param titles - the titles
 *
 * @returns a name for each
 */
export const columnKeys = (titles: readonly string[]) =>
	titles.map((title, column) =>
		title && titles.indexOf(title) === titles.lastIndexOf(title)
			? title
			: `#${column + 1}`,
	);
