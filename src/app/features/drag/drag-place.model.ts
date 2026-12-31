/*
 * Where something dragged along a list would go. Everything is measured along the
 * list, as if what is dragged were not in it: the places do not move with the gap it
 * leaves, so it never swaps back and forth under the pointer.
 */

/** The room something takes along a list. */
export interface Span {
	size: number;
	start: number;
}

/** A place to go to, and where what is dragged would start in it. */
export interface Anchor<Place> {
	at: number;
	place: Place;
}

/**
 * A span as it would be were the lifted one not in the list.
 *
 * @param span - the span
 * @param lifted - the one that is dragged
 * @param step - the room it leaves: its own, and the gap after it
 *
 * @returns the span: closer when it is after, smaller when it holds the lifted one
 */
export const closeUp = (span: Span, lifted: Span, step: number): Span => {
	if (span.start > lifted.start) return { ...span, start: span.start - step };

	const isHolder =
		span.size > lifted.size &&
		span.start + span.size >= lifted.start + lifted.size;

	return isHolder ? { ...span, size: Math.max(span.size - step, 0) } : span;
};

/**
 * The place nearest to where something dragged starts: past the middle of what is
 * next to it, that is the other side of it.
 *
 * @param anchors - the places
 * @param start - where it starts, along the list
 *
 * @returns the place; nothing when there is none
 */
export const nearestPlace = <Place>(
	anchors: ReadonlyArray<Anchor<Place>>,
	start: number,
): Place | undefined => {
	let nearest: Anchor<Place> | undefined;

	for (const anchor of anchors)
		if (
			!nearest ||
			Math.abs(anchor.at - start) < Math.abs(nearest.at - start)
		)
			nearest = anchor;

	return nearest?.place;
};

/** How near the end of a list the pointer scrolls it, and how fast at most. */
const SCROLL_FROM = 32;
const SCROLL_MAX = 14;

/**
 * How much a list scrolls each frame while something is dragged near one of its ends.
 *
 * @param point - the pointer, along the list
 * @param start - where the list starts
 * @param end - where it ends
 *
 * @returns the pixels; back when negative, none away from the ends
 */
export const scrollStep = (point: number, start: number, end: number) => {
	const pull = (depth: number) =>
		Math.min(Math.ceil((depth / SCROLL_FROM) * SCROLL_MAX), SCROLL_MAX);

	if (point < start + SCROLL_FROM) return -pull(start + SCROLL_FROM - point);
	if (point > end - SCROLL_FROM) return pull(point - (end - SCROLL_FROM));

	return 0;
};
