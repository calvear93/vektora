import {
	type RefObject,
	useEffect,
	useEffectEvent,
	useLayoutEffect,
	useRef,
	useState,
} from 'react';
import { flushSync } from 'react-dom';
import {
	LIST_ROW_HEIGHT,
	LIST_WINDOW_THRESHOLD,
} from '../../internal/listbox/list-window.model.ts';
import {
	drawsSame,
	type RowMetrics,
	rowPieces,
	scrollToSee,
} from './virtual-list.model.ts';

const INITIAL: RowMetrics = {
	rowHeight: LIST_ROW_HEIGHT,
	scrollTop: 0,
	viewport: 0,
};

/** What says that a list scrolls by itself, or that something around it does. */
const SCROLLS = /auto|overlay|scroll/u;

/** The element that scrolls the list: itself, or the nearest box around it that does; the page when none. */
const scrollerOf = (node: HTMLElement): HTMLElement => {
	for (
		let element: HTMLElement | null = node;
		element;
		element = element.parentElement
	)
		if (SCROLLS.test(getComputedStyle(element).overflowY)) return element;

	return document.documentElement;
};

/** Where what is in sight of a scroller starts and ends, on the window. */
const viewOf = (scroller: HTMLElement) => {
	if (scroller === document.documentElement)
		return { end: window.innerHeight, start: 0 };

	const start = scroller.getBoundingClientRect().top + scroller.clientTop;

	return { end: start + scroller.clientHeight, start };
};

/** Where the first row starts, on the window: that of what stands for it when it is not drawn. */
const startOf = (node: HTMLElement) =>
	(
		node.querySelector(':scope > :is([data-row], [data-gap])') ?? node
	).getBoundingClientRect().top;

const rowIn = (node: HTMLElement, at: number) =>
	node.querySelector<HTMLElement>(`:scope > [data-row="${at}"]`);

/** What takes the keyboard in a row: the row, or the first thing in it that does. */
const focusableIn = (row: HTMLElement) =>
	row.matches('button, a[href], [tabindex]')
		? row
		: row.querySelector<HTMLElement>('button, a[href], [tabindex]');

/**
 * How tall a row is, as it is laid out. Its box on the window is not it while what holds
 * the list grows into place, as a popup does: a bit less for each of a thousand rows
 * leaves the last ones out of reach.
 */
const heightOf = (row: HTMLElement) => {
	const { blockSize, borderBlockWidth, boxSizing, paddingBlock } =
		getComputedStyle(row);
	const height = Number.parseFloat(blockSize);
	const hasMore =
		boxSizing !== 'border-box' &&
		[borderBlockWidth, paddingBlock].some((size) => /[1-9]/u.test(size));

	// one that is not laid out as a box, or has more around it, tells it by its place
	return Number.isNaN(height) || hasMore
		? row.getBoundingClientRect().height
		: height;
};

const measure = (
	node: HTMLElement,
	scroller: HTMLElement,
	known: RowMetrics,
): RowMetrics => {
	const { end, start } = viewOf(scroller);
	const row = node.querySelector<HTMLElement>(':scope > [data-row]');
	const height = row ? heightOf(row) : 0;

	return {
		rowHeight: height > 0 ? height : known.rowHeight,
		scrollTop: start - startOf(node),
		viewport: end - start,
	};
};

/**
 * What a list of rows of one height draws, and how one of them is gone to. A short
 * list is drawn whole and measures nothing. Of a long one it measures a row and the
 * height in sight, and follows the scroll and the size of what scrolls it (the list,
 * a box around it, or the page): what comes into sight is drawn in the same frame.
 *
 * @param list - the element of the list
 * @param count - how many rows it has
 * @param pinned - the rows that stay in the page wherever the scroll is
 * @param scrollStart - how far it is scrolled when it appears, for one that scrolls by itself
 *
 * @returns the pieces to draw, what goes to a row, and how many are in sight
 */
export const useVirtualRows = (
	list: RefObject<HTMLElement | null>,
	count: number,
	pinned: readonly number[],
	scrollStart: number | undefined,
) => {
	const [metrics, setMetrics] = useState(INITIAL);
	// the row that waits to be drawn to take the keyboard
	const [awaited, setAwaited] = useState<number | null>(null);
	const start = useRef(scrollStart);
	// tells when the room of rows that are not drawn comes into sight
	const sight = useRef<IntersectionObserver | null>(null);
	const isLong = count > LIST_WINDOW_THRESHOLD;
	const isMeasured = metrics.viewport > 0;

	// how many rows there are is read where it is needed: a list that grows a row at a
	// time measures again, and keeps the observers it has instead of making them anew
	const counted = useRef(count);
	const measured = useRef<(() => void) | null>(null);

	useLayoutEffect(() => {
		counted.current = count;
		measured.current?.();
	}, [count]);

	useLayoutEffect(() => {
		const node = list.current;

		if (!isLong || !node) return;

		const scroller = scrollerOf(node);
		const target =
			scroller === document.documentElement ? window : scroller;
		let frame = 0;

		const read = () =>
			setMetrics((current) => {
				const next = measure(node, scroller, current);

				return drawsSame(counted.current, current, next)
					? current
					: next;
			});
		const follow = () => {
			// drawn before this frame is painted: a fast scroll shows rows, not a gap
			frame ||= requestAnimationFrame(() => {
				frame = 0;
				flushSync(read);
			});
		};
		// what scrolls it may have no size yet, or change it
		const sized =
			typeof ResizeObserver === 'function'
				? new ResizeObserver(follow)
				: undefined;

		measured.current = read;
		read();
		target.addEventListener('scroll', follow, { passive: true });
		window.addEventListener('resize', follow);
		sized?.observe(scroller);
		sized?.observe(node);
		// what is over it in the same box may come or go, and move it with no scroll
		sight.current =
			typeof IntersectionObserver === 'function'
				? new IntersectionObserver(
						(entries) => {
							if (
								entries.some(
									({ isIntersecting }) => isIntersecting,
								)
							)
								follow();
						},
						{ root: target === window ? null : scroller },
					)
				: null;

		return () => {
			measured.current = null;
			cancelAnimationFrame(frame);
			target.removeEventListener('scroll', follow);
			window.removeEventListener('resize', follow);
			sized?.disconnect();
			sight.current?.disconnect();
			sight.current = null;
		};
	}, [isLong, list]);

	// the rooms are others each time it is drawn
	useLayoutEffect(() => {
		sight.current?.disconnect();

		for (const gap of list.current?.querySelectorAll(
			':scope > [data-gap]',
		) ?? [])
			sight.current?.observe(gap);
	});

	// once its rows are measured it is as tall as it will be, and can be scrolled
	useLayoutEffect(() => {
		if (start.current === undefined || !list.current) return;
		if (isLong && !isMeasured) return;

		list.current.scrollTo({ top: start.current });
		start.current = undefined;
	}, [isLong, isMeasured, list]);

	const reveal = (at: number) => {
		const node = list.current;

		if (!node || at < 0 || at >= count) return;

		const scroller = scrollerOf(node);
		const box = rowIn(node, at)?.getBoundingClientRect();
		const { rowHeight } = measure(node, scroller, metrics);
		const top = box?.top ?? startOf(node) + at * rowHeight;
		const by = scrollToSee(
			{ end: top + (box?.height ?? rowHeight), start: top },
			viewOf(scroller),
		);

		if (by !== 0) scroller.scrollTop += by;
	};

	const focus = (at: number) => {
		const row = list.current && rowIn(list.current, at);

		reveal(at);
		if (row) focusableIn(row)?.focus({ preventScroll: true });
		else if (at >= 0 && at < count) setAwaited(at);
	};

	// where it is now, and not where it was reckoned to be
	const settle = useEffectEvent(reveal);

	// the row was drawn for it: it takes the keyboard
	useEffect(() => {
		if (awaited === null || !list.current) return;

		const row = rowIn(list.current, awaited);

		if (row) {
			settle(awaited);
			focusableIn(row)?.focus({ preventScroll: true });
		}
		// eslint-disable-next-line react-hooks/set-state-in-effect -- it was waited for once
		setAwaited(null);
	}, [awaited, list]);

	return {
		focus,
		page: Math.max(1, Math.floor(metrics.viewport / metrics.rowHeight) - 1),
		reveal,
		pieces: rowPieces(
			count,
			metrics,
			awaited === null ? pinned : [...pinned, awaited],
		),
	};
};
