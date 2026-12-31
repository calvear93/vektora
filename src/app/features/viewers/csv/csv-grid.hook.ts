import {
	clampCell,
	type GridCell,
	type GridSelection,
	rangeOf,
} from '#libs/ui-core';
import { type KeyboardEvent, useState } from 'react';

export type CellRange = NonNullable<ReturnType<typeof rangeOf>>;

/** A cell that is being written. */
export interface CellDraft extends GridCell {
	/** Typed over what it said: the arrows leave it, as in a spreadsheet. */
	isFresh: boolean;
	value: string;
}

export interface CsvGridOptions {
	canEdit: boolean;
	columns: number;
	/** How many rows a page has. */
	page: number;
	rows: number;
	reveal: (row: number, column: number) => void;
	valueOf: (cell: GridCell) => string;
	onClear: (cells: CellRange) => void;
	onCommit: (cell: GridCell, value: string) => void;
	onFill: (cells: CellRange) => void;
	onRedo: () => void;
	onUndo: () => void;
}

const ARROWS: Readonly<Record<string, readonly [row: number, column: number]>> =
	{
		ArrowDown: [1, 0],
		ArrowLeft: [0, -1],
		ArrowRight: [0, 1],
		ArrowUp: [-1, 0],
	};

/**
 * What is selected of a table and the cell that is being written, with the keys of a
 * spreadsheet: the arrows, Shift to take more, Ctrl to go to an end, Enter and F2 to write.
 *
 * @param options - what the table has, and what is done with it
 *
 * @returns the selection, the draft, and what answers the keys
 */
export const useCsvGrid = ({
	canEdit,
	columns,
	onClear,
	onCommit,
	onFill,
	onRedo,
	onUndo,
	page,
	reveal,
	rows,
	valueOf,
}: CsvGridOptions) => {
	const [asked, setAsked] = useState<GridSelection | null>(null);
	const [draft, setDraft] = useState<CellDraft | null>(null);
	const isThere = rows > 0 && columns > 0;
	// fewer rows than before: what was selected is the nearest there is
	const selection =
		asked && isThere
			? {
					anchor: clampCell(asked.anchor, rows, columns),
					focus: clampCell(asked.focus, rows, columns),
				}
			: null;
	const range = rangeOf(selection);

	const select = (cell: GridCell, hasMore = false) => {
		if (!isThere) return;

		const focus = clampCell(cell, rows, columns);

		setAsked({
			anchor: hasMore && selection ? selection.anchor : focus,
			focus,
		});
		reveal(focus.row, focus.col);
	};

	const write = (cell: GridCell, value?: string) => {
		if (canEdit)
			setDraft({
				...cell,
				isFresh: value !== undefined,
				value: value ?? valueOf(cell),
			});
	};

	const commit = (step?: readonly [row: number, column: number]) => {
		if (!draft) return;

		setDraft(null);
		if (draft.value !== valueOf(draft)) onCommit(draft, draft.value);
		if (step)
			select({ col: draft.col + step[1], row: draft.row + step[0] });
	};

	/** The keys of a cell that is being written; the rest are of its text. */
	const keyInDraft = (event: KeyboardEvent, { isFresh }: CellDraft) => {
		const isBreak =
			event.key === 'Enter' &&
			(event.altKey || event.shiftKey || event.ctrlKey);

		if (event.nativeEvent.isComposing) return false;
		if (isBreak) {
			// the browser writes it with Shift alone
			if (!event.shiftKey)
				document.execCommand('insertText', false, '\n');

			return !event.shiftKey;
		}
		if (event.key === 'Enter') commit([1, 0]);
		else if (event.key === 'Tab') commit([0, event.shiftKey ? -1 : 1]);
		else if (event.key === 'Escape') setDraft(null);
		else if (isFresh && event.key in ARROWS) commit(ARROWS[event.key]);
		else return false;

		return true;
	};

	/** The keys of a table with a cell selected. */
	const keyInGrid = (
		event: KeyboardEvent,
		{ anchor, focus }: GridSelection,
	) => {
		const isCtrl = event.ctrlKey || event.metaKey;
		const from = event.shiftKey ? focus : anchor;
		const go = (cell: GridCell) => select(cell, event.shiftKey);
		const arrow = ARROWS[event.key];

		if (event.altKey) return false;
		if (arrow) {
			const [down, right] = arrow;

			go(
				isCtrl
					? {
							col: right ? (right > 0 ? columns : 0) : from.col,
							row: down ? (down > 0 ? rows : 0) : from.row,
						}
					: { col: from.col + right, row: from.row + down },
			);

			return true;
		}

		const letter = event.key.toLowerCase();

		if (isCtrl) {
			const actions: Record<string, () => void> = {
				a: () =>
					setAsked({
						anchor: { col: 0, row: 0 },
						focus: { col: columns - 1, row: rows - 1 },
					}),
				d: () => range && onFill(range),
				end: () => go({ col: columns, row: rows }),
				home: () => go({ col: 0, row: 0 }),
				y: onRedo,
				z: event.shiftKey ? onRedo : onUndo,
			};
			const isOfText = letter === 'd' || letter === 'y' || letter === 'z';

			if (!(letter in actions) || (isOfText && !canEdit)) return false;

			actions[letter]();

			return true;
		}

		const actions: Record<string, () => void> = {
			backspace: () => range && onClear(range),
			delete: () => range && onClear(range),
			end: () => go({ col: columns, row: from.row }),
			enter: () =>
				canEdit
					? write(anchor)
					: go({ col: from.col, row: from.row + 1 }),
			f2: () => write(anchor),
			home: () => go({ col: 0, row: from.row }),
			pagedown: () => go({ col: from.col, row: from.row + page }),
			pageup: () => go({ col: from.col, row: from.row - page }),
			tab: () =>
				select({
					col: anchor.col + (event.shiftKey ? -1 : 1),
					row: anchor.row,
				}),
		};
		// past the last cell of a row, the key goes on to what is after the table
		const isLeaving =
			letter === 'tab' &&
			(event.shiftKey ? anchor.col === 0 : anchor.col === columns - 1);

		if (!(letter in actions) || isLeaving) return false;

		actions[letter]();

		return true;
	};

	return {
		commit,
		draft,
		range,
		select,
		selection,
		setDraft,
		setSelection: setAsked,
		write,
		onKeyDown: (event: KeyboardEvent) => {
			const isTaken = draft
				? keyInDraft(event, draft)
				: selection !== null && keyInGrid(event, selection);

			if (!isTaken) return;

			event.preventDefault();
			event.stopPropagation();
		},
	};
};

export type CsvGrid = ReturnType<typeof useCsvGrid>;
