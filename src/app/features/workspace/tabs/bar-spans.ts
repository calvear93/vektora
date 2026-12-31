import { type Point } from '../../drag/drag-ghost.ts';
import { layoutPoint } from '../../drag/slide.hook.ts';
import { type SpanOf } from './tab-place.model.ts';

/** What says each part of the bar, by its attribute. */
const PARTS = {
	chip: 'data-group-id',
	section: 'data-group-section',
	tab: 'data-tab-id',
} as const;

/**
 * The element of a tab, or of a whole group, in the bar.
 *
 * @param strip - the bar
 * @param id - the tab or the group
 *
 * @returns the element; nothing when it is not drawn
 */
export const elementOf = (strip: HTMLElement, id: string) =>
	strip.querySelector<HTMLElement>(
		`[data-tab-id="${CSS.escape(id)}"], [data-group-section="${CSS.escape(id)}"]`,
	);

/**
 * Where a point of the window is along what a bar holds, scrolled or not.
 *
 * @param strip - the bar
 * @param axis - the direction it is laid out in
 * @param point - the point
 *
 * @returns how far from where what it holds starts
 */
export const alongBar = (strip: HTMLElement, axis: 'x' | 'y', point: Point) => {
	const box = strip.getBoundingClientRect();

	return axis === 'x'
		? point.x - box.left - strip.clientLeft + strip.scrollLeft
		: point.y - box.top - strip.clientTop + strip.scrollTop;
};

/**
 * Where the parts of a bar are: where each goes, not where it is seen while it slides.
 *
 * @param strip - the bar
 * @param axis - the direction it is laid out in
 *
 * @returns what tells the room of a part, by its id
 */
export const spansIn =
	(strip: HTMLElement, axis: 'x' | 'y'): SpanOf =>
	(id, part) => {
		const found = strip.querySelector<HTMLElement>(
			`[${PARTS[part]}="${CSS.escape(id)}"]`,
		);

		if (!found) return undefined;

		const { x, y } = layoutPoint(found, strip);

		return axis === 'x'
			? { size: found.offsetWidth, start: x }
			: { size: found.offsetHeight, start: y };
	};
