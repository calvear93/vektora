import { type RefObject, useEffect, useEffectEvent } from 'react';

/** How often what is under the pointer is looked for, in milliseconds. */
const LOOK = 120;

/** How often it is looked for again under a pointer that rests: what is there goes on. */
const REST = 600;

export interface PointerLook {
	/** Something in the frame of the terminal, from which it is found. */
	anchor: RefObject<HTMLElement | null>;
	/** What came up for what is there: on it, nothing else is looked for. */
	buttons: RefObject<HTMLElement | null>;
	isOn: boolean;
	/** Nothing is under the pointer any more. */
	leave: () => void;
	look: (frame: HTMLElement, x: number, y: number) => void;
}

/**
 * Looks for what is under the pointer over a terminal, at a pace that costs nothing: when
 * it moves, when the terminal scrolls under it, and now and then while it rests.
 *
 * @param options - what looks, and where
 */
export const usePointerLook = ({
	anchor,
	buttons,
	isOn,
	leave,
	look,
}: PointerLook) => {
	const onLook = useEffectEvent(look);
	const onLeave = useEffectEvent(leave);

	useEffect(() => {
		const frame = anchor.current?.parentElement;

		if (!isOn || !frame) return;

		let timer: ReturnType<typeof setTimeout> | undefined;
		// the look that is on its way is of the pointer: one that moves does not put it off
		let isSoon = false;
		let at = { x: 0, y: 0 };
		const later = (wait = LOOK) => {
			timer ??= setTimeout(() => {
				timer = undefined;
				isSoon = false;
				onLook(frame, at.x, at.y);
				// what is written meanwhile moves what is under a pointer that rests
				later(REST);
			}, wait);
		};
		const soon = () => {
			if (isSoon) return;

			clearTimeout(timer);
			timer = undefined;
			isSoon = true;
			later();
		};
		const moved = (event: PointerEvent) => {
			// on its own buttons, they stay; choosing text, they are in the way
			if (
				buttons.current?.contains(event.target as Node) ||
				event.buttons !== 0
			)
				return;
			at = { x: event.clientX, y: event.clientY };
			soon();
		};
		const left = () => {
			clearTimeout(timer);
			timer = undefined;
			isSoon = false;
			onLeave();
		};
		// what is under the pointer is another thing once it scrolls
		const scrolled = () => {
			onLeave();
			soon();
		};

		frame.addEventListener('pointermove', moved);
		frame.addEventListener('pointerleave', left);
		frame.addEventListener('wheel', scrolled, { passive: true });
		globalThis.addEventListener('keydown', left, { capture: true });

		return () => {
			left();
			frame.removeEventListener('pointermove', moved);
			frame.removeEventListener('pointerleave', left);
			frame.removeEventListener('wheel', scrolled);
			globalThis.removeEventListener('keydown', left, { capture: true });
		};
	}, [anchor, buttons, isOn]);
};
