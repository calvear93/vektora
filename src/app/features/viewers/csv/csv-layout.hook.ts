import {
	type RefObject,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import { type CsvColumn } from './csv-table.hook.ts';

/** The height of a row, in pixels: only those in sight are drawn. */
export const ROW = 30;

/** How much is drawn past each edge, so that a scroll never shows a gap. */
const SPARE_ROWS = 12;
const SPARE_WIDTH = 400;

/** What is drawn before the size of the table is known. */
const USUAL = { height: 600, width: 1200 };

/** The room a cell has beside its text, and how wide a letter is until it is measured. */
const AROUND = 28;
const LETTER = 7.6;

/** A column where it is drawn. */
export interface PlacedColumn extends CsvColumn {
	/** Where it starts, from the first one. */
	left: number;
	/** Its place among the ones on show. */
	place: number;
	width: number;
}

const placeColumns = (
	columns: readonly CsvColumn[],
	own: Readonly<Record<string, number>>,
	letter: number,
): PlacedColumn[] => {
	const shown = columns.filter(({ look }) => !look.isHidden);
	let left = 0;

	// the ones that stay at the left come first
	return [
		...shown.filter(({ look }) => look.isPinned),
		...shown.filter(({ look }) => !look.isPinned),
	].map((column, place) => {
		const width =
			own[column.key] ?? Math.ceil(column.letters * letter) + AROUND;
		const placed = { ...column, left, place, width };

		left += width;

		return placed;
	});
};

/** What is kept of where a table is scrolled to. */
export interface CsvScroll {
	left: number;
	top: number;
}

/**
 * Where each column of a table is, and which rows and columns are in sight.
 *
 * @param scroller - what scrolls
 * @param options - what the table has
 * @param options.columns - its columns
 * @param options.digits - how many the number of its last row has
 * @param options.isEmpty - whether there is no table: nothing scrolls then
 * @param options.kept - where it was scrolled to when it was left
 * @param options.own - the widths the person set, in pixels, by the column
 * @param options.rows - how many rows it shows
 *
 * @returns the columns where they are, what is in sight, and what scrolls to a cell
 */
export const useCsvLayout = (
	scroller: RefObject<HTMLDivElement | null>,
	{
		columns,
		digits,
		isEmpty,
		kept,
		own,
		rows,
	}: {
		columns: readonly CsvColumn[];
		digits: number;
		isEmpty: boolean;
		kept: CsvScroll | undefined;
		own: Readonly<Record<string, number>>;
		rows: number;
	},
) => {
	const [size, setSize] = useState(USUAL);
	const [letter, setLetter] = useState(LETTER);
	// by steps: a scroll of some pixels draws nothing again
	const [scroll, setScroll] = useState<CsvScroll>(
		kept ?? { left: 0, top: 0 },
	);
	const first = useRef(kept);

	// where it was scrolled to, before it is seen
	useLayoutEffect(() => {
		if (first.current) scroller.current?.scrollTo(first.current);
	}, [scroller]);

	useLayoutEffect(() => {
		const element = scroller.current;

		if (!element) return;

		const ruler = element.querySelector('[data-ruler]');
		const measure = () => {
			setSize({
				height: element.clientHeight || USUAL.height,
				width: element.clientWidth || USUAL.width,
			});

			const wide = ruler?.getBoundingClientRect().width;

			if (wide) setLetter(wide / 10);
		};
		const observer = new ResizeObserver(measure);

		observer.observe(element);
		if (ruler) observer.observe(ruler);

		return () => observer.disconnect();
	}, [isEmpty, scroller]);

	const placed = useMemo(
		() => placeColumns(columns, own, letter),
		[columns, letter, own],
	);
	const pinned = placed.filter(({ look }) => look.isPinned);
	const rest = placed.slice(pinned.length);
	const pinnedWidth = pinned.reduce((sum, { width }) => sum + width, 0);
	const from = scroll.left + pinnedWidth - SPARE_WIDTH;
	const to = scroll.left + size.width + SPARE_WIDTH;
	const drawn = rest.filter(
		({ left, width }) => left + width >= from && left <= to,
	);
	const numberWidth = Math.ceil(digits * letter) + AROUND;
	const lastPlaced = placed.at(-1);
	const width = lastPlaced ? lastPlaced.left + lastPlaced.width : 0;
	// fewer rows than before may leave the scroll past the end
	const inSight = Math.ceil(size.height / ROW);
	const top = Math.max(
		0,
		Math.min(Math.floor(scroll.top / ROW), rows - inSight) - SPARE_ROWS,
	);
	const before = drawn[0]?.left ?? pinnedWidth;
	const lastDrawn = drawn.at(-1);
	const after = lastDrawn
		? width - lastDrawn.left - lastDrawn.width
		: width - pinnedWidth;
	const key = [
		...pinned.map(({ width: wide }) => wide),
		before - pinnedWidth,
		...drawn.map(({ width: wide }) => wide),
		after,
	]
		.map((wide) => `${wide}px`)
		.join(' ');
	const shownKey = `${pinned.length} ${drawn[0]?.place} ${drawn.length}`;
	// the same ones while the same are in sight: a row that has them is not drawn again
	const inView = useMemo(() => {
		const [count, start, size] = shownKey.split(' ').map(Number);

		return {
			drawn: placed.slice(start || count, (start || count) + size),
			pinned: placed.slice(0, count),
		};
	}, [placed, shownKey]);

	return {
		...inView,
		columns: placed,
		numberWidth,
		pinnedWidth,
		/** The columns of the grid: the ones that stay, a gap, the ones in sight, a gap. */
		template: key,
		width,
		/** How many rows a page has, the titles aside. */
		page: Math.max(1, inSight - 2),
		rows: { count: inSight + 2 * SPARE_ROWS, first: top },
		onScroll: ({ scrollLeft, scrollTop }: Element) => {
			const next = {
				left: Math.floor(scrollLeft / 100) * 100,
				top: Math.floor(scrollTop / ROW) * ROW,
			};

			setScroll((now) =>
				now.left === next.left && now.top === next.top ? now : next,
			);
		},
		scroll,
		/** Brings a cell into sight, clear of the titles and of what stays at the left. */
		reveal: (row: number, place: number) => {
			const element = scroller.current;
			const column = placed[place];

			if (!element || !column) return;

			const { clientHeight, clientWidth, scrollLeft, scrollTop } =
				element;
			const start = row * ROW;
			const free = clientWidth - numberWidth - pinnedWidth;

			if (start < scrollTop) element.scrollTo({ top: start });
			else if (start + 2 * ROW > scrollTop + clientHeight)
				element.scrollTo({ top: start + 2 * ROW - clientHeight });

			if (column.look.isPinned) return;

			const at = column.left - pinnedWidth;

			if (at < scrollLeft || column.width > free)
				element.scrollTo({ left: at });
			else if (at + column.width > scrollLeft + free)
				element.scrollTo({ left: at + column.width - free });
		},
	};
};

export type CsvLayout = ReturnType<typeof useCsvLayout>;
