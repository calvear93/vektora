/*
 * An answer in JSON as rows: what is seen of it folded and unfolded, where each value
 * is, and what a path picks of it. A number is kept as it was written: an identifier
 * with more digits than a number holds is not another one.
 */

/** A number whose digits a number of the language would lose. */
export class WrittenNumber {
	toJSON() {
		// written again as it came, where the engine can
		return 'rawJSON' in JSON
			? (
					JSON as unknown as { rawJSON: (text: string) => unknown }
				).rawJSON(this.text)
			: Number(this.text);
	}

	constructor(readonly text: string) {}
}

/**
 * Reads JSON without losing the digits of its long numbers.
 *
 * @param text - the text
 *
 * @returns the value, in an object; nothing when it is not JSON
 */
export const readJson = (text: string): { value: unknown } | null => {
	try {
		return {
			value: JSON.parse(text, ((
				_key: string,
				value: unknown,
				context?: { source?: string },
			) =>
				typeof value === 'number' &&
				context?.source !== undefined &&
				/^-?\d+$/u.test(context.source) &&
				String(value) !== context.source
					? new WrittenNumber(context.source)
					: value) as (key: string, value: unknown) => unknown),
		};
	} catch {
		return null;
	}
};

/** A part of the way to a value: the name of a field, or a place in a list. */
export type Step = number | string;

const PLAIN = /^[\p{L}$_][\p{L}\p{N}$_]*$/u;

/**
 * The way to a value, as it is written in a script: `items[0].id`.
 *
 * @param steps - the way
 *
 * @returns it, written
 */
export const writePath = (steps: readonly Step[]) =>
	steps
		.map((step, at) =>
			typeof step === 'number'
				? `[${step}]`
				: PLAIN.test(step)
					? `${at === 0 ? '' : '.'}${step}`
					: `[${JSON.stringify(step)}]`,
		)
		.join('');

/**
 * Reads a way to some values: `items[*].id`, `$.items[0]`, `["a name"].x`.
 *
 * @param text - what was typed
 *
 * @returns its parts, `*` being any; nothing when it cannot be read
 */
export const readPath = (text: string): Step[] | null => {
	const steps: Step[] = [];
	let rest = text.trim().replace(/^\$/u, '');

	while (rest !== '') {
		const part =
			/^\.?(?<name>[\p{L}$_][\p{L}\p{N}$\-_]*|\*)|^\.?\[\s*(?:(?<place>\d+|\*)|(?<quoted>"(?:[^"\\]|\\.)*"|'[^']*'))\s*\]/u.exec(
				rest,
			);

		if (!part) return null;

		const { name, place, quoted } = part.groups ?? {};

		if (name !== undefined) steps.push(name);
		else if (place !== undefined)
			steps.push(place === '*' ? place : Number(place));
		else if (quoted.startsWith('"')) {
			const read = readJson(quoted);

			if (!read) return null;

			steps.push(String(read.value));
		} else steps.push(quoted.slice(1, -1));

		rest = rest.slice(part[0].length);
	}

	return steps;
};

/** Whether a value has others in it. */
export const isBranch = (value: unknown): value is object =>
	typeof value === 'object' &&
	value !== null &&
	!(value instanceof WrittenNumber);

const entriesOf = (value: object): Array<[Step, unknown]> =>
	Array.isArray(value)
		? value.map((item, at) => [at, item])
		: Object.entries(value);

/** A value, and the way to it. */
export interface Found {
	steps: Step[];
	value: unknown;
}

/**
 * What a way picks of a value.
 *
 * @param value - the value
 * @param path - the way, as `readPath` gives it
 *
 * @returns what is there, with where it is
 */
export const pick = (value: unknown, path: readonly Step[]): Found[] => {
	let found: Found[] = [{ steps: [], value }];

	for (const step of path)
		found = found.flatMap(({ steps, value: held }) =>
			isBranch(held)
				? entriesOf(held)
						.filter(([key]) => step === '*' || key === step)
						.map(([key, inside]) => ({
							steps: [...steps, key],
							value: inside,
						}))
				: [],
		);

	return found;
};

export type JsonType =
	'boolean' | 'list' | 'null' | 'number' | 'object' | 'text';

/**
 * What a value is.
 *
 * @param value - the value
 *
 * @returns its type
 */
export const typeOf = (value: unknown): JsonType => {
	if (value === null || value === undefined) return 'null';
	if (Array.isArray(value)) return 'list';
	if (value instanceof WrittenNumber || typeof value === 'number')
		return 'number';
	if (typeof value === 'boolean') return 'boolean';

	return typeof value === 'object' ? 'object' : 'text';
};

/** A line of the tree. */
export interface JsonRow {
	/** The way to it, written: one to each value. */
	id: string;
	depth: number;
	/** `end` closes what an `open` one starts; a `shut` one has it all in a line. */
	kind: 'end' | 'open' | 'shut' | 'value';
	steps: Step[];
	type: JsonType;
	value: unknown;
	/** How many it has, for one with others in it. */
	count?: number;
	/** What tells it from the others while it is shut. */
	hint?: string;
	/** Its name in the object it is in, or its place in the list. */
	label?: Step;
}

/** The fields that tell a thing from another, by how well they do. */
const TELLING = [
	'name',
	'title',
	'nombre',
	'titulo',
	'label',
	'code',
	'codigo',
	'id',
];

/** What tells a thing from the others of its list, while it is shut. */
const hintOf = (value: object) => {
	if (Array.isArray(value)) return undefined;

	const fields = Object.entries(value);
	const held =
		TELLING.map((name) =>
			fields.find(([key]) => key.toLowerCase() === name),
		).find((field) => field && !isBranch(field[1])) ??
		fields.find(([, inside]) => !isBranch(inside));

	if (!held) return undefined;

	const text =
		held[1] instanceof WrittenNumber ? held[1].text : String(held[1]);

	return text.length > 48 ? `${text.slice(0, 47)}…` : text;
};

/** With more than this, a tree starts with its lists shut. */
const MANY = 400;

/**
 * What of a value starts shut: in a long one, what is in its lists.
 *
 * @param value - the value
 *
 * @returns the ways to what is shut
 */
export const shutAtFirst = (value: unknown) => {
	const shut = new Set<string>();
	let count = 0;
	const visit = (inside: unknown, steps: Step[]) => {
		if (!isBranch(inside)) return;

		for (const [key, held] of entriesOf(inside)) {
			count += 1;
			if (isBranch(held)) {
				// a list of things is read one thing at a time
				if (steps.length > 0 || Array.isArray(inside))
					shut.add(writePath([...steps, key]));
				visit(held, [...steps, key]);
			}
		}
	};

	visit(value, []);

	return count > MANY ? shut : new Set<string>();
};

/**
 * The lines of a value: what is shut takes one.
 *
 * @param value - the value
 * @param shut - the ways to what is shut
 *
 * @returns its lines
 */
export const rowsOf = (
	value: unknown,
	shut: ReadonlySet<string>,
): JsonRow[] => {
	const rows: JsonRow[] = [];
	const visit = (inside: unknown, steps: Step[], label?: Step) => {
		const id = writePath(steps);
		const base = {
			id,
			depth: steps.length,
			label,
			steps,
			type: typeOf(inside),
			value: inside,
		};

		if (!isBranch(inside))
			return void rows.push({ ...base, kind: 'value' });

		const entries = entriesOf(inside);

		if (entries.length === 0 || shut.has(id))
			return void rows.push({
				...base,
				count: entries.length,
				hint: hintOf(inside),
				kind: 'shut',
			});

		rows.push({ ...base, count: entries.length, kind: 'open' });
		for (const [key, held] of entries) visit(held, [...steps, key], key);
		rows.push({ ...base, id: `${id}/`, kind: 'end', label: undefined });
	};

	visit(value, []);

	return rows;
};

/**
 * A value in one line, as it is copied or shown.
 *
 * @param value - the value
 *
 * @returns its text: a text as it is, without quotes
 */
export const plainText = (value: unknown) => {
	if (typeof value === 'string') return value;
	if (value instanceof WrittenNumber) return value.text;

	return JSON.stringify(value, null, isBranch(value) ? 2 : undefined);
};

/** A list of things, as a table: its columns, and what each thing has in them. */
export interface JsonTable {
	columns: string[];
	rows: Array<Record<string, unknown>>;
	/** The way to the list. */
	steps: Step[];
}

/** How many columns a table has at most: past them it is no easier to read. */
const COLUMNS = 40;

/**
 * The list of a value, when it has one to be seen as a table: itself, or the first one
 * of things that it holds.
 *
 * @param value - the value
 *
 * @returns the table; nothing when there is no list of objects
 */
export const tableOf = (value: unknown): JsonTable | null => {
	const isList = (held: unknown): held is Array<Record<string, unknown>> =>
		Array.isArray(held) &&
		held.length > 0 &&
		held.every((item) => isBranch(item) && !Array.isArray(item));
	const found: Found | undefined = isList(value)
		? { steps: [], value }
		: isBranch(value) && !Array.isArray(value)
			? Object.entries(value)
					.filter(([, held]) => isList(held))
					.map(([key, held]) => ({ steps: [key], value: held }))
					.at(0)
			: undefined;

	if (!found) return null;

	const rows = found.value as Array<Record<string, unknown>>;
	const columns = new Set<string>();

	for (const row of rows)
		for (const name of Object.keys(row))
			if (columns.size < COLUMNS) columns.add(name);

	return { columns: [...columns], rows, steps: found.steps };
};
