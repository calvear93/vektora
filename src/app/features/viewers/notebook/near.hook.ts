import { type RefObject, useEffect, useState } from 'react';

/** How far from the edge of what is in sight something is already near. */
const MARGIN = '800px';

/**
 * Whether an element came near what is in sight, once. What is heavy waits for it: a
 * notebook has hundreds of cells, and each one is an editor.
 *
 * @param element - the element
 *
 * @returns whether it did
 */
export const useNear = (element: RefObject<Element | null>) => {
	const [isNear, setNear] = useState(
		() => typeof IntersectionObserver === 'undefined',
	);

	useEffect(() => {
		if (isNear || !element.current) return;

		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some(({ isIntersecting }) => isIntersecting))
					setNear(true);
			},
			{ rootMargin: MARGIN },
		);

		observer.observe(element.current);

		return () => observer.disconnect();
	}, [element, isNear]);

	return isNear;
};
