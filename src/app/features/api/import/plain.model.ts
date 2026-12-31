/*
 * What is read of a file of another program: something that may lack anything, or be
 * anything.
 */

export type Plain = Readonly<Partial<Record<string, unknown>>>;

/**
 * Whether a value is an object that is no list.
 *
 * @param value - the value
 *
 * @returns whether it is
 */
export const isObject = (value: unknown): value is Plain =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * A value as an object.
 *
 * @param value - the value
 *
 * @returns it; an empty one when it is not
 */
export const objectOf = (value: unknown): Plain =>
	isObject(value) ? value : {};

/**
 * The objects of a list.
 *
 * @param value - the value
 *
 * @returns them; none when it is no list
 */
export const listOf = (value: unknown): Plain[] =>
	Array.isArray(value) ? value.filter(isObject) : [];

/**
 * A value as a text.
 *
 * @param value - the value
 *
 * @returns it; empty for what is no text, number or yes and no
 */
export const textOf = (value: unknown): string =>
	typeof value === 'string'
		? value
		: typeof value === 'number' || typeof value === 'boolean'
			? String(value)
			: '';

/**
 * What an object has of its own under a name: never what every object has.
 *
 * @param held - the object
 * @param name - the name
 *
 * @returns the value
 */
export const own = (held: Plain, name: string): unknown =>
	Object.hasOwn(held, name) ? held[name] : undefined;

/**
 * What a text says before the first of some letters.
 *
 * @param text - the text
 * @param marks - the letters
 *
 * @returns it whole when it has none of them
 */
export const before = (text: string, ...marks: readonly string[]) => {
	const places = marks
		.map((mark) => text.indexOf(mark))
		.filter((at) => at !== -1);

	return places.length === 0 ? text : text.slice(0, Math.min(...places));
};
