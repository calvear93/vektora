import { type PointerEvent as ReactPointerEvent } from 'react';

/*
 * A press that becomes a drag. Pointer events, not the drag and drop of the browser:
 * that one is unreliable inside a web view on Windows.
 */

/** How far the pointer goes before a press is a drag. */
const THRESHOLD = 6;

/** What a drag tells as it goes. */
export interface DragHandlers {
	/** It ended: let go, or called off (Escape, or the system took the pointer). */
	onEnd: (isDropped: boolean) => void;
	/** The pointer moved, the first time included. */
	onMove: (event: PointerEvent) => void;
	/** The press is a drag from now on. */
	onStart: (event: PointerEvent) => void;
}

/** The click that ends a drag is not a click on what was dragged. */
const swallowClick = () => {
	const listening = new AbortController();
	const options = { capture: true, signal: listening.signal };

	globalThis.addEventListener(
		'click',
		(event) => {
			event.preventDefault();
			event.stopPropagation();
		},
		options,
	);

	return () => setTimeout(() => listening.abort());
};

/**
 * Follows a press until it is let go, and tells of it once it is a drag. Escape calls
 * a drag off, and reaches nothing else.
 *
 * @param event - the press
 * @param holder - the element that goes on hearing the pointer outside the window; it
 * has to outlive the drag
 * @param handlers - what is told
 */
export const pressToDrag = (
	event: Pick<
		ReactPointerEvent,
		'button' | 'clientX' | 'clientY' | 'pointerId'
	>,
	holder: Element,
	handlers: DragHandlers,
) => {
	if (event.button !== 0) return;

	const { clientX, clientY, pointerId } = event;
	const listening = new AbortController();
	const options = { capture: true, signal: listening.signal };
	const root = document.documentElement;
	let isMoving = false;
	let letGo: (() => void) | undefined;

	const end = (isDropped: boolean) => {
		listening.abort();
		if (!isMoving) return;

		delete root.dataset.dragging;
		handlers.onEnd(isDropped);
	};

	globalThis.addEventListener(
		'pointermove',
		(move) => {
			if (move.pointerId !== pointerId) return;

			if (!isMoving) {
				const distance = Math.hypot(
					move.clientX - clientX,
					move.clientY - clientY,
				);

				if (distance < THRESHOLD) return;

				isMoving = true;
				root.dataset.dragging = '';
				letGo = swallowClick();
				holder.setPointerCapture?.(pointerId);
				handlers.onStart(move);
			}

			handlers.onMove(move);
		},
		options,
	);
	globalThis.addEventListener(
		'pointerup',
		(up) => {
			if (up.pointerId !== pointerId) return;

			end(true);
			letGo?.();
		},
		options,
	);
	globalThis.addEventListener(
		'pointercancel',
		(cancel) => {
			if (cancel.pointerId !== pointerId) return;

			end(false);
			letGo?.();
		},
		options,
	);
	globalThis.addEventListener(
		'keydown',
		(key) => {
			if (key.key !== 'Escape' || !isMoving) return;

			// it is about the drag: the terminal does not hear it
			key.preventDefault();
			key.stopImmediatePropagation();
			end(false);
			// the button is still down: the click it makes is of the drag too
			for (const type of ['pointerup', 'pointercancel'] as const)
				globalThis.addEventListener(type, () => letGo?.(), {
					once: true,
				});
		},
		options,
	);
};

/** Whether the person asked for less motion, as the kit writes it on the page. */
export const isStill = () =>
	document.documentElement.dataset.motion === 'reduce';
