/*
 * A list the person puts in order: the ids of what it holds, moved one at a time.
 */

/**
 * A list with one of its ids some places on, or back. It stops at the ends.
 *
 * @param ids - the list
 * @param id - the one that moves
 * @param step - how many places; back when negative
 *
 * @returns the list; the same one when it cannot move
 */
export const shift = (
	ids: readonly string[],
	id: string,
	step: number,
): readonly string[] => {
	const from = ids.indexOf(id);
	const to = Math.min(Math.max(from + step, 0), ids.length - 1);

	return from === -1 || to === from
		? ids
		: ids.toSpliced(from, 1).toSpliced(to, 0, id);
};

/**
 * Puts things in the order of a list of their ids. What the list does not name goes
 * after, as it came.
 *
 * @param items - the things
 * @param order - the ids, in order
 *
 * @returns the things in that order
 */
export const inOrder = <T extends { id: string }>(
	items: readonly T[],
	order: readonly string[],
): T[] => {
	const place = ({ id }: T) => {
		const at = order.indexOf(id);

		return at === -1 ? order.length : at;
	};

	return items.toSorted((one, other) => place(one) - place(other));
};
