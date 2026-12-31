/** Which columns of a result are seen, in which order, and which stay at the left. */
export interface ColumnsLayout {
	/** The columns on show, by their place in the result. */
	order: readonly number[];
	/** How many of the first ones stay in sight when the rest scrolls. */
	pinned: number;
}

/**
 * The columns as the server gave them.
 *
 * @param count - how many there are
 *
 * @returns all of them, in their order
 */
export const plainLayout = (count: number): ColumnsLayout => ({
	order: Array.from({ length: count }, (_, column) => column),
	pinned: 0,
});

/**
 * Whether the columns are as the server gave them.
 *
 * @param layout - the columns on show
 * @param count - how many there are
 *
 * @returns whether nothing was changed
 */
export const isPlain = ({ order, pinned }: ColumnsLayout, count: number) =>
	pinned === 0 &&
	order.length === count &&
	order.every((column, place) => column === place);

/**
 * Takes a column to another place. One that comes among the ones that stay is one of them,
 * and one that is taken out of there is not.
 *
 * @param layout - the columns on show
 * @param from - the place of the column
 * @param to - the place it is taken to
 *
 * @returns the columns on show
 */
export const moveColumn = (
	{ order, pinned }: ColumnsLayout,
	from: number,
	to: number,
): ColumnsLayout => {
	const column = order[from];

	if (column === undefined || to < 0 || to >= order.length || from === to)
		return { order, pinned };

	const rest = order.toSpliced(from, 1);
	const left = from < pinned ? pinned - 1 : pinned;

	return {
		order: rest.toSpliced(to, 0, column),
		pinned: to < left || (from < pinned && to < pinned) ? left + 1 : left,
	};
};

/**
 * Shows a column or takes it away; the last one stays. One that comes back goes after the
 * one it followed.
 *
 * @param layout - the columns on show
 * @param column - the column, by its place in the result
 *
 * @returns the columns on show
 */
export const toggleColumn = (
	layout: ColumnsLayout,
	column: number,
): ColumnsLayout => {
	const { order, pinned } = layout;
	const place = order.indexOf(column);

	if (place !== -1)
		return order.length === 1
			? layout
			: {
					order: order.toSpliced(place, 1),
					pinned: place < pinned ? pinned - 1 : pinned,
				};

	const before = order.findLastIndex((one) => one < column) + 1;

	return {
		order: order.toSpliced(before, 0, column),
		pinned: before < pinned ? pinned + 1 : pinned,
	};
};

/**
 * Makes a column stay at the left, after the ones that do, or lets it go.
 *
 * @param layout - the columns on show
 * @param place - its place among them
 *
 * @returns the columns on show
 */
export const togglePin = (
	{ order, pinned }: ColumnsLayout,
	place: number,
): ColumnsLayout => {
	const rest = order.toSpliced(place, 1);
	const next = place < pinned ? pinned - 1 : pinned;

	return {
		order: rest.toSpliced(next, 0, order[place]!),
		pinned: place < pinned ? next : next + 1,
	};
};
