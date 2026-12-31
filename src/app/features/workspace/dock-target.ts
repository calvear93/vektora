import { type Side } from '../../layout/layout.model.ts';
import { type BarTarget, type DockTarget } from './dock.store.ts';
import { type Box, zoneAt, zoneBox } from './pane-layout.model.ts';

/** How far from the edge of the window a closed bar is already offered. */
export const BAND = 44;

/** How much of a bar, at each end of it, parts it in two. */
const PART = 0.28;

/** The box an element takes, with no fields of its own to copy. */
export const boxOf = (element: Element): Box => {
	const { height, left, top, width } = element.getBoundingClientRect();

	return { height, left, top, width };
};

const isIn = ({ height, left, top, width }: Box, x: number, y: number) =>
	x >= left && x < left + width && y >= top && y < top + height;

/** The bar of a side, as it is on the page. */
export const barElement = (side: Side) =>
	document.querySelector<HTMLElement>(`[data-bar="${side}"]`);

/** Whether the bar of a side is open, as it is on the page. */
export const isBarOpen = (side: Side) =>
	barElement(side)?.hasAttribute('data-open') ?? false;

/** Where the bars and what is worked on are; the bar at the bottom is in `center`. */
const areaOf = (name: 'center' | 'shell') =>
	document.querySelector(`[data-area="${name}"]`);

/**
 * The edge where a closed bar would open: what is let go there goes to it.
 *
 * @param side - the bar
 * @param size - how much of it: the band that offers it, or all it would take
 *
 * @returns the box; nothing without a page
 */
export const edgeBox = (side: Side, size: number): Box | undefined => {
	const area = areaOf(side === 'bottom' ? 'center' : 'shell');

	if (!area) return undefined;

	const box = boxOf(area);

	if (side === 'bottom')
		return { ...box, height: size, top: box.top + box.height - size };

	return {
		...box,
		left: side === 'left' ? box.left : box.left + box.width - size,
		width: size,
	};
};

/**
 * Where something let go goes to, on the page.
 *
 * @param target - where it lands
 *
 * @returns the box; nothing when it leaves the window
 */
export const landingBox = (target: DockTarget): Box | undefined => {
	if (target === 'window') return undefined;

	if (target === 'tabs') {
		const bar = document.querySelector('[data-tab-bar]');

		return bar ? boxOf(bar) : undefined;
	}
	if ('side' in target) {
		const bar = barElement(target.side);

		return bar && isBarOpen(target.side)
			? boxOf(bar)
			: edgeBox(target.side, BAND);
	}

	const frame = document.querySelector(
		`[data-pane-frame="${CSS.escape(target.paneId)}"]`,
	);

	return frame ? zoneBox(boxOf(frame), target.zone) : undefined;
};

/**
 * The place among what a half of a bar has, for something let go over its names.
 *
 * @param strip - what holds the names
 * @param x - the pointer, across
 * @param ownItem - what is dragged: it does not count
 *
 * @returns how many of the others are before it
 */
const placeAlong = (strip: Element, x: number, ownItem: string) =>
	[...strip.querySelectorAll<HTMLElement>('[data-bar-item]')].filter(
		(item) => {
			const { left, width } = item.getBoundingClientRect();

			return item.dataset.barItem !== ownItem && left + width / 2 < x;
		},
	).length;

const inBar = (
	bar: HTMLElement,
	under: Element,
	{ item, x, y }: { item: string; x: number; y: number },
): BarTarget => {
	const side = bar.dataset.bar as Side;
	const halves = [...bar.querySelectorAll('[data-bar-half]')];
	const half = under.closest('[data-bar-half]');
	const at = half && halves.indexOf(half) === 1 ? 1 : 0;
	const strip = under.closest('[data-bar-strip]');

	if (strip) return { at, index: placeAlong(strip, x, item), side };

	// two halves at most, and none without something in it
	if (halves.length !== 1 || (bar.dataset.items ?? item) === item)
		return { at, side };

	const box = boxOf(bar);
	const along =
		side === 'bottom'
			? (x - box.left) / box.width
			: (y - box.top) / box.height;

	return { at: along < PART ? 'start' : along > 1 - PART ? 'end' : at, side };
};

/**
 * Where something dragged over the window would land: in a bar, on a pane, at the
 * zone the pointer is in, or among the tabs. A closed bar is offered at its edge.
 *
 * @param x - the pointer, across
 * @param y - the pointer, down
 * @param own - what is dragged, which is no place to land: its pane, and what it is
 * in a bar, a view or a tab
 * @param last - where it would have landed until now
 *
 * @returns the target; nothing over neither
 */
export const dockTargetAt = (
	x: number,
	y: number,
	own: { item?: string; paneId?: string },
	last?: DockTarget,
): DockTarget | undefined => {
	const under = document.elementFromPoint(x, y);
	const button = under?.closest<HTMLElement>('[data-bar-button]');

	if (button) return { at: 0, side: button.dataset.barButton as Side };

	const bar = under?.closest<HTMLElement>('[data-bar]');

	if (bar && under) return inBar(bar, under, { item: own.item ?? '', x, y });
	if (under?.closest('[role="tablist"]')) return 'tabs';

	for (const side of ['left', 'right', 'bottom'] as const) {
		const edge = isBarOpen(side) ? undefined : edgeBox(side, BAND);

		if (edge && isIn(edge, x, y)) return { at: 0, side };
	}

	const frame = under?.closest<HTMLElement>('[data-pane-frame]');
	const paneId = frame?.dataset.paneFrame;

	return frame && paneId && paneId !== own.paneId
		? {
				paneId,
				zone: zoneAt(
					frame.getBoundingClientRect(),
					x,
					y,
					typeof last === 'object' &&
						'paneId' in last &&
						last.paneId === paneId
						? last.zone
						: undefined,
				),
			}
		: undefined;
};
