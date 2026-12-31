import { useEffect, useEffectEvent, useRef } from 'react';

/** How far from the end of what is in sight more is already asked for. */
const MARGIN = '400px';

/** What an element scrolls in; the margin counts only from there. */
const scrollerOf = (element: HTMLElement) => {
	let one = element.parentElement;

	while (one && !/auto|scroll/u.test(getComputedStyle(one).overflowY))
		one = one.parentElement;

	return one;
};

/**
 * Asks for more of a list as its end comes near. What it gives goes on the last thing
 * of the list, the button that asks for more: who does not scroll presses it.
 *
 * @param onMore - asks for more
 * @param count - how many there are: with more of them the end is looked at again,
 * since a short list may still not fill what is in sight. With none it is not looked at
 *
 * @returns the reference for the end of the list
 */
export const useMoreOnScroll = <Element extends HTMLElement>(
	onMore: () => void,
	count: number | null,
) => {
	const end = useRef<Element>(null);
	const more = useEffectEvent(onMore);

	useEffect(() => {
		if (
			count === null ||
			!end.current ||
			typeof IntersectionObserver === 'undefined'
		)
			return;

		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some(({ isIntersecting }) => isIntersecting))
					more();
			},
			{ root: scrollerOf(end.current), rootMargin: MARGIN },
		);

		observer.observe(end.current);

		return () => observer.disconnect();
	}, [count]);

	return end;
};
