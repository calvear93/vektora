import { type RefObject, useLayoutEffect, useReducer, useRef } from 'react';
import { type Point } from './drag-ghost.ts';
import { isStill } from './drag-press.ts';
import { flashCurrent, holdStill, seeLeave } from './leave.ts';

/** What says an element slides to its new place, and which one it is. */
export const SLIDES = 'data-slide-id';

/** What says an element is the current one. */
const CURRENT = '[data-active]';

const DURATION = 160;

/** Where an element is laid out in the page, as if nothing were scrolled or moved. */
const pagePoint = (element: HTMLElement): Point => {
	let x = element.offsetLeft;
	let y = element.offsetTop;

	for (
		let holder = element.offsetParent;
		holder instanceof HTMLElement;
		holder = holder.offsetParent
	) {
		x += holder.offsetLeft + holder.clientLeft;
		y += holder.offsetTop + holder.clientTop;
	}

	return { x, y };
};

/**
 * Where an element is laid out inside another, whatever it is being moved by: a box
 * that is sliding is measured where it goes, not where it is.
 *
 * @param element - the element
 * @param root - what it is inside of
 *
 * @returns its corner, from the inner corner of the other
 */
export const layoutPoint = (element: HTMLElement, root: HTMLElement): Point => {
	const own = pagePoint(element);
	const origin = pagePoint(root);

	return {
		x: own.x - origin.x - root.clientLeft,
		y: own.y - origin.y - root.clientTop,
	};
};

/** How far what holds an element is from its place, for it slides with it. */
const NONE: Point = { x: 0, y: 0 };

/**
 * How far each element starts from its new place, so that it seems to come from the
 * one it was at. One inside another that slides is carried by it: it only makes up
 * the rest.
 *
 * @param before - where each was seen, by its id
 * @param now - where each is, by its id, what holds others first
 * @param holderOf - what holds an element, when that slides too
 *
 * @returns how far each starts; the ones that do not move are left out
 */
export const slidesOf = (
	before: ReadonlyMap<string, Point>,
	now: ReadonlyMap<string, Point>,
	holderOf: (id: string) => string | undefined,
) => {
	const whole = new Map<string, Point>();
	const slides = new Map<string, Point>();

	for (const [id, place] of now) {
		const from = before.get(id);
		const carried = whole.get(holderOf(id) ?? '') ?? NONE;
		// one that was not there comes with what holds it
		const far = from
			? { x: from.x - place.x, y: from.y - place.y }
			: carried;
		const own = { x: far.x - carried.x, y: far.y - carried.y };

		whole.set(id, far);
		if (Math.abs(own.x) >= 1 || Math.abs(own.y) >= 1) slides.set(id, own);
	}

	return slides;
};

/** How far an element is from its place now, by the slide it is in the middle of. */
const offsetOf = (element: HTMLElement): Point => {
	const { transform } = getComputedStyle(element);

	if (!transform || transform === 'none') return NONE;

	const { m41, m42 } = new DOMMatrixReadOnly(transform);

	return { x: m41, y: m42 };
};

/** What was in the list the last time it was drawn. */
interface Kept {
	element: HTMLElement;
	height: number;
	/** What holds it, when that slides too. */
	holder?: string;
	parent: HTMLElement | null;
}

/** What closing one of the list needs to be seen. */
export interface Leaving {
	/** The direction the list is laid out in. */
	axis: 'x' | 'y';
	/** Whether one that is not in the list any more was closed, and not just folded. */
	isGone: (id: string) => boolean;
}

/**
 * Which of the ones that were in a list have to be seen leaving it: the ones that were
 * closed, each group as one when it goes with all it held.
 *
 * @param before - what held each, by its id
 * @param now - the ids there are
 * @param isGone - whether one was closed
 *
 * @returns their ids, in the order they were in
 */
export const leftOf = (
	before: ReadonlyMap<string, string | undefined>,
	now: ReadonlySet<string>,
	isGone: (id: string) => boolean,
) => {
	const isLeft = (id: string) =>
		!now.has(id) &&
		isGone(id) &&
		// a group that was undone is gone too, and its tabs are not
		[...before].every(([other, holder]) => holder !== id || isGone(other));

	return [...before.keys()].filter((id) => {
		const holder = before.get(id);

		return isLeft(id) && !(holder && isLeft(holder));
	});
};

/**
 * Has the elements of a list slide to their new places when their order changes. Each
 * says which it is with `data-slide-id`; the one being dragged (`data-lifted`) does
 * not slide: its place is a gap. One that is closed is seen leaving first, with the
 * others still, and then they close the gap.
 *
 * @param list - the element that holds them
 * @param order - what the order is, as a text: they slide when it changes
 * @param leaving - how one that is closed leaves; at once without it
 */
export const useSlide = (
	list: RefObject<HTMLElement | null>,
	order: string,
	leaving?: Leaving,
) => {
	const kept = useRef<{
		elements: Map<string, Kept>;
		order: string;
		places: Map<string, Point>;
	}>(null);
	// once a gap is closed the list is measured again, for the next change
	const [, settle] = useReducer((count: number) => count + 1, 0);

	useLayoutEffect(() => {
		const root = list.current;

		if (!root) return;

		const elements = new Map(
			[...root.querySelectorAll<HTMLElement>(`[${SLIDES}]`)].map(
				(element) => [element.getAttribute(SLIDES)!, element],
			),
		);
		const holderOf = (id: string) =>
			elements
				.get(id)
				?.parentElement?.closest(`[${SLIDES}]`)
				?.getAttribute(SLIDES) ?? undefined;
		const before = kept.current;
		const isChanged = before !== null && before.order !== order;
		const left =
			isChanged && leaving
				? leftOf(
						new Map(
							[...before.elements].map(([id, { holder }]) => [
								id,
								holder,
							]),
						),
						new Set(elements.keys()),
						leaving.isGone,
					)
				: [];

		for (const id of left) {
			const { element, height, parent } = before!.elements.get(id)!;

			if (!parent?.isConnected) continue;

			const ids = [...before!.elements.keys()];
			// the next that is still where it was, beside it
			const next = ids
				.slice(ids.indexOf(id) + 1)
				.map((other) => elements.get(other))
				.find((other) => other?.parentElement === parent);

			const release = holdStill(root);

			seeLeave({ element, height, next, parent }, leaving!.axis, () => {
				release();
				settle();
			});
		}
		if (
			left.some(
				(id) =>
					before!.elements.get(id)!.element.matches(CURRENT) ||
					before!.elements.get(id)!.element.querySelector(CURRENT),
			)
		)
			flashCurrent(root.querySelector(`[${SLIDES}]${CURRENT}`));

		const places = new Map(
			[...elements].map(([id, element]) => [
				id,
				layoutPoint(element, root),
			]),
		);

		kept.current = {
			elements: new Map(
				[...elements].map(([id, element]) => [
					id,
					{
						element,
						height: element.offsetHeight,
						holder: holderOf(id),
						parent: element.parentElement,
					},
				]),
			),
			order,
			places,
		};

		// the gap that closes carries the others: they do not slide by themselves
		if (!isChanged || left.length > 0 || isStill()) return;

		// one stopped half way starts from there
		const seen = new Map(before.places);

		for (const [id, element] of elements) {
			const from = seen.get(id);

			if (!from) continue;

			let { x, y } = from;

			for (
				let current: Element | null | undefined = element;
				current instanceof HTMLElement && root.contains(current);
				current = current.parentElement?.closest(`[${SLIDES}]`)
			) {
				const offset = offsetOf(current);

				x += offset.x;
				y += offset.y;
			}
			seen.set(id, { x, y });
		}

		for (const [id, { x, y }] of slidesOf(seen, places, holderOf)) {
			const element = elements.get(id)!;

			if (
				element.hasAttribute('data-lifted') ||
				typeof element.animate !== 'function'
			)
				continue;

			for (const animation of element.getAnimations())
				if (animation.id === SLIDES) animation.cancel();
			element.animate(
				[
					{ transform: `translate(${x}px, ${y}px)` },
					{ transform: 'none' },
				],
				{
					duration: DURATION,
					easing: 'cubic-bezier(0.2, 0, 0, 1)',
					id: SLIDES,
				},
			);
		}
	});
};
