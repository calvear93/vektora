/*
 * The buttons of a bar in the order the person gave them: the ones they moved first, as
 * they left them, and after them the ones the app added since, as it has them.
 */

/**
 * Puts the buttons of a bar in the order that is kept of it.
 *
 * @param ids - the buttons the bar has, as the app orders them
 * @param kept - the order the person left, which may name buttons that are gone
 *
 * @returns the buttons, in order
 */
export const orderTools = <T extends string>(
	ids: readonly T[],
	kept: readonly string[] | undefined,
): T[] => {
	if (!kept || kept.length === 0) return [...ids];

	const known = new Set<string>(ids);
	const placed = kept.filter((id): id is T => known.has(id));
	const seen = new Set<string>(placed);

	// one that was never moved stays after the one it follows in the app
	return ids.reduce<T[]>((ordered, id, at) => {
		if (seen.has(id)) return ordered;

		const before = ids
			.slice(0, at)
			.findLast((other) => ordered.includes(other));
		const place = before === undefined ? 0 : ordered.indexOf(before) + 1;

		return ordered.toSpliced(place, 0, id);
	}, placed);
};

/**
 * The place of a button after another one, counted among the others.
 *
 * @param ids - the buttons, in order
 * @param id - the one that moves
 * @param before - the one it goes after; none to go first
 * @param isShown - whether one is on show: the ones that are not keep their places
 *
 * @returns the place
 */
export const placeBeside = <T extends string>(
	ids: readonly T[],
	id: T,
	before: string | undefined,
	isShown: (id: T) => boolean,
) => {
	const others = ids.filter((other) => other !== id);

	return before === undefined
		? Math.max(0, others.findIndex(isShown))
		: others.indexOf(before as T) + 1;
};

/**
 * Takes a button to another place of its bar.
 *
 * @param ids - the buttons, in order
 * @param id - the one that moves
 * @param to - the place it takes, counted among the others
 *
 * @returns the new order; the same one when nothing changes
 */
export const moveTool = <T extends string>(
	ids: readonly T[],
	id: T,
	to: number,
): readonly T[] => {
	const from = ids.indexOf(id);
	const place = Math.max(0, Math.min(ids.length - 1, to));

	if (from === -1 || from === place) return ids;

	return ids.toSpliced(from, 1).toSpliced(place, 0, id);
};

/**
 * Reads the orders that are kept, whatever was written there.
 *
 * @param value - what is kept
 *
 * @returns the order of each bar, by its name
 */
export const readToolOrders = (value: unknown): Record<string, string[]> => {
	if (typeof value !== 'object' || value === null) return {};

	return Object.fromEntries(
		Object.entries(value).flatMap(([bar, order]) =>
			Array.isArray(order)
				? [[bar, order.filter((id) => typeof id === 'string')]]
				: [],
		),
	);
};
