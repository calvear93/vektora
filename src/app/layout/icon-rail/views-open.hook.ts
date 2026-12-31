import {
	type FocusEvent,
	type KeyboardEvent,
	type PointerEvent,
	type RefObject,
	useEffect,
	useRef,
	useState,
} from 'react';

/** How long the pointer rests on the foot of the rail before its views come out. */
const OPEN_AFTER = 120;

/** How long they stay once it leaves: enough to cross to another one. */
const CLOSE_AFTER = 320;

/** What keeps them out with the pointer somewhere else: a menu, or one that is dragged. */
const isHeld = (foot: Element | null) =>
	foot?.querySelector('[data-tool-dragged]') !== null ||
	document.querySelector('[role="menu"]') !== null;

/**
 * When the views at the foot of the rail are out, for who has them put away: a moment
 * after the pointer gets there, at once with the keyboard, and with a press of a finger.
 *
 * @param foot - the foot of the rail
 * @param isEnabled - whether they are put away at all
 *
 * @returns whether they are out, what takes them out, and the handlers of the foot
 */
export const useViewsOpen = (
	foot: RefObject<HTMLElement | null>,
	isEnabled: boolean,
) => {
	const [isOpen, setOpen] = useState(false);
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
	const open = (after = 0) => {
		clearTimeout(timer.current);
		if (isEnabled) timer.current = setTimeout(() => setOpen(true), after);
	};
	const leave = () => {
		clearTimeout(timer.current);
		timer.current = setTimeout(function look() {
			// it came back, or it is not done here: it is looked at again
			if (foot.current?.matches(':hover')) return;
			if (isHeld(foot.current))
				timer.current = setTimeout(look, CLOSE_AFTER);
			else setOpen(false);
		}, CLOSE_AFTER);
	};

	useEffect(() => () => clearTimeout(timer.current), []);

	return {
		isOpen: isOpen && isEnabled,
		open: () => open(),
		handlers: {
			onPointerLeave: leave,
			onBlur: (event: FocusEvent<HTMLElement>) => {
				if (!event.currentTarget.contains(event.relatedTarget)) leave();
			},
			onKeyDown: (event: KeyboardEvent) => {
				if (event.key !== 'Escape') return;

				clearTimeout(timer.current);
				setOpen(false);
			},
			// not as the focus gets there: a dialog that closes gives it back to the button
			// of the settings, and nobody went to the views then
			onKeyUp: (event: KeyboardEvent) => {
				if (event.key === 'Tab') open();
			},
			onPointerEnter: ({ buttons, pointerType }: PointerEvent) => {
				// a finger has no hover, and a held button is dragging something
				if (pointerType === 'mouse' && buttons === 0) open(OPEN_AFTER);
			},
		},
	};
};
