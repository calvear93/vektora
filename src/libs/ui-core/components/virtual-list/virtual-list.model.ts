import {
	LIST_WINDOW_THRESHOLD,
	listWindowOf,
} from '../../internal/listbox/list-window.model.ts';
import { treeLayoutOf } from '../tree/tree-window.model.ts';

/** What was measured of a long list: the height of a row, how far it is scrolled and the height in sight. */
export interface RowMetrics {
	rowHeight: number;
	/** How far the first row is above the top of what scrolls the list. */
	scrollTop: number;
	viewport: number;
}

/** A part of a list as drawn: a row, or the room (in px) of the rows left out from `from` on. */
export type RowPiece =
	| { from: number; gap: number; row?: undefined }
	| { row: number; gap?: undefined };

/**
 * What a list draws, in order: every row of a short one; of a long one, the rows in
 * sight, a few around them and the pinned ones, with the room of the rest. A room is
 * told by the first row it stands for, and not by its order: what is drawn never
 * changes its place among the rest, since an element that is moved in the page loses
 * the focus.
 *
 * @param count - how many rows the list has
 * @param metrics - what was measured of it
 * @param pinned - the rows that stay in the page wherever the scroll is
 *
 * @returns the pieces to draw
 */
export const rowPieces = (
	count: number,
	metrics: RowMetrics,
	pinned: readonly number[],
): RowPiece[] => {
	if (count <= LIST_WINDOW_THRESHOLD)
		return Array.from({ length: count }, (_, row) => ({ row }));

	const { rowHeight } = metrics;
	let next = 0;

	return treeLayoutOf(
		listWindowOf({ ...metrics, count }),
		pinned,
		// every row has one height: none is taller than the others
		Array.from({ length: count + 1 }, () => 0),
		{ plain: rowHeight, tall: rowHeight },
	).map((piece): RowPiece => {
		const from = next;

		if (piece.gap === undefined) {
			next = piece.row + 1;

			return { row: piece.row };
		}

		next += Math.round(piece.gap / rowHeight);

		return { from, gap: piece.gap };
	});
};

/**
 * Whether two measures draw the same: the list is not drawn again between them.
 *
 * @param count - how many rows the list has
 * @param one - what was measured
 * @param other - what is measured now
 *
 * @returns whether they do
 */
export const drawsSame = (
	count: number,
	one: RowMetrics,
	other: RowMetrics,
) => {
	const before = listWindowOf({ ...one, count });
	const after = listWindowOf({ ...other, count });

	return (
		before.start === after.start &&
		before.end === after.end &&
		one.rowHeight === other.rowHeight
	);
};

/**
 * How far to scroll for a row to be seen whole: as little as it takes, and nothing for
 * one that already is.
 *
 * @param row - where the row starts and ends, in px
 * @param row.end - where it ends
 * @param row.start - where it starts
 * @param view - where what is in sight starts and ends
 * @param view.end - where it ends
 * @param view.start - where it starts
 *
 * @returns how many px to scroll, up when less than zero
 */
export const scrollToSee = (
	row: { end: number; start: number },
	view: { end: number; start: number },
) => {
	if (row.start < view.start) return row.start - view.start;

	// one taller than what is in sight is seen from its start
	return row.end > view.end
		? Math.min(row.end - view.end, row.start - view.start)
		: 0;
};

/**
 * The row a key goes to from another: the arrows to the one beside it, Page Up and
 * Page Down as far as is in sight, Home and End to the ends.
 *
 * @param key - the key pressed
 * @param from - the row that has the keyboard
 * @param count - how many rows there are
 * @param page - how many are in sight
 *
 * @returns the row; nothing for a key that does not move
 */
export const rowByKey = (
	key: string,
	from: number,
	count: number,
	page: number,
) => {
	const steps: Readonly<Record<string, number>> = {
		ArrowDown: 1,
		ArrowUp: -1,
		End: count,
		Home: -count,
		PageDown: page,
		PageUp: -page,
	};
	const step = steps[key];

	return step === undefined || count === 0
		? undefined
		: Math.min(count - 1, Math.max(0, from + step));
};
