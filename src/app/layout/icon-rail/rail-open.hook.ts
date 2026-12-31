import {
	type FocusEvent,
	type KeyboardEvent,
	type PointerEvent,
	useEffect,
	useRef,
	useState,
} from 'react';

/** How long the pointer rests on the rail before it opens, in milliseconds. */
const OPEN_AFTER = 260;

/** How long it stays once the pointer leaves. */
const CLOSE_AFTER = 200;

/**
 * When the rail of icons is open over the content: a moment after the pointer is on
 * it, and at once when the keyboard gets there. A press on an icon is answered with no
 * names coming out, and nothing opens while something is dragged.
 *
 * @param isEnabled - whether it opens at all
 *
 * @returns whether it is open, and the handlers of the rail
 */
export const useRailOpen = (isEnabled: boolean) => {
	const [isOpen, setOpen] = useState(false);
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
	const wait = (after: number, next: boolean) => {
		clearTimeout(timer.current);
		timer.current = setTimeout(() => setOpen(next), after);
	};

	useEffect(() => () => clearTimeout(timer.current), []);

	return {
		isOpen,
		handlers: {
			onPointerLeave: () => wait(CLOSE_AFTER, false),
			onBlur: (event: FocusEvent<HTMLElement>) => {
				if (
					!event.currentTarget.contains(event.relatedTarget) &&
					!event.currentTarget.matches(':hover')
				)
					wait(0, false);
			},
			onKeyDown: (event: KeyboardEvent) => {
				if (event.key === 'Escape') wait(0, false);
			},
			// not as the focus gets there: a dialog that closes gives it back, and nobody
			// went to the rail then
			onKeyUp: (event: KeyboardEvent) => {
				if (isEnabled && event.key === 'Tab') wait(0, true);
			},
			onPointerDown: () => {
				if (!isOpen) clearTimeout(timer.current);
			},
			onPointerEnter: ({ buttons, pointerType }: PointerEvent) => {
				// a finger has no hover, and a held button is dragging something
				if (isEnabled && pointerType === 'mouse' && buttons === 0)
					wait(OPEN_AFTER, true);
				else clearTimeout(timer.current);
			},
		},
	};
};
