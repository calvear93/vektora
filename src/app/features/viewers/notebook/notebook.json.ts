/*
 * JSON that is written back as it was read. A notebook is kept in git: opening it and
 * changing a cell must not touch the rest. JavaScript reads `1.0` as `1`, and `\u003c`
 * as `<`; what it would write otherwise is kept here as it was in the file.
 */

export type Json = Json[] | JsonObject | boolean | number | string | null;

/** An object of a notebook, with what the app does not know of it too. */
export interface JsonObject {
	readonly [key: string]: Json | undefined;
}

type Reviver = (
	key: string,
	value: unknown,
	context?: { source?: string },
) => unknown;

/** What the browser has and TypeScript does not describe yet. */
const json = JSON as unknown as {
	parse: (text: string, reviver?: Reviver) => unknown;
	isRawJSON?: (value: unknown) => value is { rawJSON: string };
	rawJSON?: (text: string) => unknown;
};

/** Keeps a number or a text as it was written, when it would be written otherwise. */
const keep: Reviver = (_key, value, context) => {
	const source = context?.source;

	if (source === undefined || !json.rawJSON) return value;
	if (typeof value === 'number')
		return String(value) === source ? value : json.rawJSON(source);
	// a text with nothing escaped is written the same: the long ones are pictures
	if (typeof value === 'string' && source.includes('\\'))
		return JSON.stringify(value) === source ? value : json.rawJSON(source);

	return value;
};

/**
 * Reads a JSON, with what is needed to write it back as it was.
 *
 * @param text - the text
 *
 * @returns what it says: its values are read with {@link plain}
 */
export const readJson = (text: string) => json.parse(text, keep) as Json;

/**
 * A value as JavaScript knows it.
 *
 * @param value - a value of what {@link readJson} gave
 *
 * @returns the value, all the way down
 */
export const plain = (value: Json | undefined): Json | undefined => {
	if (typeof value !== 'object' || value === null) return value;
	if (json.isRawJSON?.(value)) return JSON.parse(value.rawJSON) as Json;
	if (Array.isArray(value)) return value.map((item) => plain(item) ?? null);

	return Object.fromEntries(
		Object.entries(value).map(([key, item]) => [key, plain(item)]),
	);
};

/**
 * An object of a notebook.
 *
 * @param value - what should be one
 *
 * @returns the object; an empty one for anything else
 */
export const objectOf = (value: Json | undefined): JsonObject =>
	typeof value === 'object' &&
	value !== null &&
	!Array.isArray(value) &&
	!json.isRawJSON?.(value)
		? value
		: {};

/**
 * A text of a notebook, which may be written as the list of its lines.
 *
 * @param value - the text, or its lines
 *
 * @returns the text; empty for anything else
 */
export const textOf = (value: Json | undefined): string => {
	const read = plain(value);

	if (Array.isArray(read)) return read.map(textOf).join('');

	return typeof read === 'string' ? read : '';
};
