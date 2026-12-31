/** How long the cursor stays on, and then off, in milliseconds. */
const PHASE = 530;

/**
 * Blinks the cursor of a terminal with a clock. The animation the screen brings has the
 * whole page styled again on each frame, over a hundred times a second, for something
 * that changes twice: this changes a mark of the element, and only while the terminal
 * has the keyboard and the window is on show. While the person types, the cursor stays
 * on.
 *
 * @param element - the element of the terminal: it is marked `data-cursor-off`
 *
 * @returns `wake` puts the cursor on and starts over; `dispose` ends it
 */
export const blinkCursor = (element: HTMLElement) => {
	let timer: ReturnType<typeof setInterval> | undefined;
	const stop = () => {
		clearInterval(timer);
		timer = undefined;
		delete element.dataset.cursorOff;
	};
	const start = () => {
		stop();

		if (document.visibilityState !== 'visible') return;

		timer = setInterval(() => {
			if (element.dataset.cursorOff === undefined)
				element.dataset.cursorOff = '';
			else delete element.dataset.cursorOff;
		}, PHASE);
	};
	const look = () => {
		if (element.contains(document.activeElement)) start();
		else stop();
	};

	element.addEventListener('focusin', start);
	element.addEventListener('focusout', stop);
	document.addEventListener('visibilitychange', look);
	look();

	return {
		dispose: () => {
			stop();
			element.removeEventListener('focusin', start);
			element.removeEventListener('focusout', stop);
			document.removeEventListener('visibilitychange', look);
		},
		wake: () => {
			if (timer !== undefined) start();
		},
	};
};
