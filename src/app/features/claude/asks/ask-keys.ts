/*
 * The keyboard of a terminal while a card is over it. What Claude asks there is under the
 * card: a key would answer it, or a part of it, without being seen.
 */

/** The keys that answer, choose or write; the rest move the page, or stop Claude. */
const NAMED = new Set([
	'ArrowDown',
	'ArrowLeft',
	'ArrowRight',
	'ArrowUp',
	'Backspace',
	'Delete',
	'Enter',
	'Tab',
]);

/** The card over a terminal. One that is folded was left to it. */
const cardOver = (paneId: string) =>
	document.querySelector<HTMLElement>(
		// what the app itself is asked is not in the terminal: it goes on being written in
		`[data-asks-of="${CSS.escape(paneId)}"] > section[data-ask]:not([data-kind='app'])`,
	);

/**
 * Gives the card over a terminal a key typed in it, and the keyboard with it.
 *
 * @param paneId - the pane of the terminal
 * @param event - the key
 *
 * @returns whether it was taken: the terminal is not given it then
 */
export const giveKeyToCard = (paneId: string, event: KeyboardEvent) => {
	const { altKey, ctrlKey, key, metaKey } = event;

	// AltGr writes: it comes as both of them
	if (metaKey || ctrlKey !== altKey) return false;
	if ([...key].length !== 1 && !NAMED.has(key)) return false;

	const card = cardOver(paneId);

	if (!card) return false;

	card.focus({ preventScroll: true });
	// one that is held down was meant for what was there before
	if (!event.repeat && key !== 'Tab')
		card.dispatchEvent(
			new KeyboardEvent('keydown', {
				bubbles: true,
				cancelable: true,
				code: event.code,
				key,
				shiftKey: event.shiftKey,
			}),
		);

	return true;
};
