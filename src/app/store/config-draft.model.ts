/*
 * What the person changed in the settings and did not apply yet, told as places
 * (`window.explorer.rows`): what is on show against what is written.
 */

type Tree = Readonly<Record<string, unknown>>;

const isTree = (value: unknown): value is Tree =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Whether two values say the same, whatever the order of the names in them.
 *
 * @param one - a value
 * @param other - another
 *
 * @returns whether they do
 */
export const isSame = (one: unknown, other: unknown): boolean => {
	if (Object.is(one, other)) return true;
	if (typeof one !== 'object' || typeof other !== 'object') return false;
	if (one === null || other === null) return false;

	const names = new Set([...Object.keys(one), ...Object.keys(other)]);

	return [...names].every((name) =>
		isSame((one as Tree)[name], (other as Tree)[name]),
	);
};

/**
 * The places where two settings differ. A list is one value: it is told whole.
 *
 * @param written - the settings as they are written
 * @param shown - the ones on show
 *
 * @returns the names that lead to each place
 */
export const changedPlaces = (
	written: unknown,
	shown: unknown,
	at: readonly string[] = [],
): string[][] => {
	if (Object.is(written, shown)) return [];
	if (!isTree(written) || !isTree(shown))
		return isSame(written, shown) ? [] : [[...at]];

	return [
		...new Set([...Object.keys(written), ...Object.keys(shown)]),
	].flatMap((name) =>
		changedPlaces(written[name], shown[name], [...at, name]),
	);
};

const put = (
	held: unknown,
	[name, ...rest]: readonly string[],
	value: unknown,
): unknown => {
	if (name === undefined) return value;

	const { [name]: before, ...others } = isTree(held) ? held : {};
	const after = put(before, rest, value);

	return after === undefined ? others : { ...others, [name]: after };
};

/**
 * Puts what was changed and not written over settings that were written meanwhile: by
 * another window, or by something that is done at once.
 *
 * @param written - the settings the changes were made on
 * @param shown - those, with the changes
 * @param next - what is written now
 *
 * @returns what is written now, with the changes
 */
export const rebased = <Settings>(
	written: Settings,
	shown: Settings,
	next: Settings,
): Settings =>
	changedPlaces(written, shown).reduce<unknown>(
		(held, place) =>
			put(
				held,
				place,
				place.reduce<unknown>(
					(value, name) => (value as Tree)[name],
					shown,
				),
			),
		next,
	) as Settings;

/**
 * Takes some places back to what they were.
 *
 * @param shown - the settings with changes
 * @param written - the ones the changes were made on
 * @param places - the places
 *
 * @returns the settings, with those places as they are written
 */
export const putBack = <Settings>(
	shown: Settings,
	written: Settings,
	places: ReadonlyArray<readonly string[]>,
): Settings =>
	places.reduce<unknown>(
		(held, place) =>
			put(
				held,
				place,
				place.reduce<unknown>(
					(value, name) => (value as Tree | undefined)?.[name],
					written,
				),
			),
		shown,
	) as Settings;
