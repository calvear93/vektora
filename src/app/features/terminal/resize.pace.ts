/** How long a size has to stay for a terminal to take it, in milliseconds. */
export const SETTLED = 100;

/**
 * When a terminal takes the size of its pane: the first change at once, and the ones
 * that follow, as while an edge is dragged, when they stop. Each size makes its program
 * draw everything again.
 *
 * It is always done in a task of its own. Where a size is observed it would be too late
 * for the frame: the canvas is empty once it changes, until the next one is drawn.
 *
 * @param fit - takes the size
 *
 * @returns what is told of each change, and what drops the one that waits
 */
export const createResizePace = (fit: () => void) => {
	let last = -Infinity;
	let timer: ReturnType<typeof setTimeout> | undefined;

	return {
		cancel: () => clearTimeout(timer),
		change: () => {
			const now = performance.now();
			const isFirst = now - last > SETTLED;

			last = now;
			clearTimeout(timer);
			timer = setTimeout(fit, isFirst ? 0 : SETTLED);
		},
	};
};
