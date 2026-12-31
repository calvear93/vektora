import { scrollStep } from './drag-place.model.ts';

/**
 * Scrolls a list by itself while something is dragged near one of its ends.
 *
 * @param list - the list
 * @param axis - the direction it goes in
 * @param onScroll - called after each step: what is under the pointer is another
 *
 * @returns what tells it where the pointer is, and what stops it
 */
export const scrollAtEnds = (
	list: HTMLElement,
	axis: 'x' | 'y',
	onScroll: () => void,
) => {
	const side = axis === 'x' ? 'scrollLeft' : 'scrollTop';
	let point: number | null = null;
	let frame = 0;

	const run = () => {
		frame = 0;
		if (point === null) return;

		const box = list.getBoundingClientRect();
		const step =
			axis === 'x'
				? scrollStep(point, box.left, box.right)
				: scrollStep(point, box.top, box.bottom);
		const before = list[side];

		if (step === 0) return;

		list[side] += step;
		// at its end there is nothing more to bring
		if (list[side] === before) return;

		onScroll();
		frame = requestAnimationFrame(run);
	};

	return {
		/** The pointer, along the list; `null` once it left it. */
		to: (next: number | null) => {
			point = next;
			frame ||= requestAnimationFrame(run);
		},
		stop: () => {
			point = null;
			cancelAnimationFrame(frame);
		},
	};
};
