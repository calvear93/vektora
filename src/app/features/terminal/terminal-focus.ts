import { getSession } from './terminal.registry.ts';

/*
 * Who has the keyboard. A terminal that opens takes it, and keeps it until the person
 * presses something: a menu, a dialog or a search that closes gives the focus back to
 * what opened it, a moment after the terminal took it.
 */

/** What is written in, or asks something: it keeps the keyboard. */
const KEEPERS =
	'[data-rename], [data-ask], [data-composer], dialog[open], [role="menu"]';

/** How long a terminal that opened gets the keyboard back, in milliseconds. */
const HOLD = 1500;

/**
 * Lets something be pressed with the pointer and leaves the keyboard where it is: the
 * terminal goes on with it, also after a menu that gives it back, or a button that is
 * gone once pressed. For the `mousedown` of what stands around the terminals.
 *
 * @param event - the press
 */
export const keepKeyboard = (
	event: Pick<MouseEvent, 'preventDefault' | 'target'>,
) => {
	const pressed = event.target;

	// a name that is being written is done when something else is pressed
	if (
		document.activeElement?.closest('[data-rename]') ||
		(pressed instanceof Element && pressed.closest('input, textarea'))
	)
		return;

	event.preventDefault();
};

/**
 * Gives a terminal the keyboard nobody has, once: whatever takes it from then on, the
 * person meant to write there.
 *
 * @param paneId - the pane of the terminal
 */
export const lendKeyboard = (paneId: string) => {
	requestAnimationFrame(() => {
		if (document.activeElement === document.body)
			getSession(paneId)?.focus();
	});
};

let release: (() => void) | undefined;

/** Lets go of the keyboard a terminal was being given: something else is meant to have it. */
export const letKeyboardGo = () => release?.();

/**
 * Gives a terminal the keyboard once the page has drawn it, and gives it back if
 * something else takes it before the person presses a key or the pointer.
 *
 * @param paneId - the pane of the terminal
 *
 * @returns what stops it
 */
export const giveKeyboard = (paneId: string) => {
	release?.();

	const holding = new AbortController();
	const stop = () => {
		holding.abort();
		if (release === stop) release = undefined;
	};
	const take = () => {
		if (holding.signal.aborted || document.activeElement?.closest(KEEPERS))
			return;

		const session = getSession(paneId);

		if (session && !session.element.contains(document.activeElement))
			session.focus();
	};
	// after what moved the focus is done with it
	const takeSoon = () => requestAnimationFrame(take);
	const options = { capture: true, signal: holding.signal };

	document.addEventListener('focusin', takeSoon, options);
	document.addEventListener('close', takeSoon, options);
	globalThis.addEventListener('pointerdown', stop, options);
	globalThis.addEventListener('keydown', stop, options);
	// what takes it later is not what was closing: it is meant to have it
	setTimeout(stop, HOLD);
	release = stop;
	takeSoon();

	return stop;
};
