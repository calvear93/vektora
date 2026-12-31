/*
 * What is written with the keyboard on nothing that is written in goes to the terminal
 * on show: after a press on a button, a list or a file that is only read, the next
 * letter is for the agent.
 */

/** What takes letters by itself: a field, a list that finds by letter, a question. */
const TAKES_LETTERS = [
	'input',
	'textarea',
	'select',
	'iframe',
	'[contenteditable]:not([contenteditable="false"])',
	'[role="combobox"]',
	'[role="textbox"]',
	'[role="listbox"]',
	'[role="menu"]',
	'[role="menubar"]',
	'[role="grid"]',
	'[data-rename]',
	'[data-ask]',
	'[data-composer]',
].join(',');

/** What a space presses, and does not write. */
const PRESSED_BY_SPACE =
	'button, a[href], summary, audio, video, [role="button"], [role="treeitem"], [role="tab"], [role="option"], [role="switch"], [role="checkbox"], [role="radio"], [tabindex="0"]';

/** A file on show that is only read: its text has the keyboard and takes no letter. */
const READ_ONLY = '[data-code-viewer][data-read-only]';

/** The parts of a key press that tell what it writes. */
export type TypedKey = Pick<
	KeyboardEvent,
	| 'altKey'
	| 'ctrlKey'
	| 'defaultPrevented'
	| 'getModifierState'
	| 'isComposing'
	| 'key'
	| 'metaKey'
>;

/**
 * Whether a key writes something: a letter, an accent that waits for its letter, or a
 * paste.
 *
 * @param event - the key
 *
 * @returns whether it does
 */
export const isWriting = (event: TypedKey) => {
	const { altKey, ctrlKey, key, metaKey } = event;
	// AltGr writes `@` and `{` in many keyboards, and Windows says it with both
	const isAltGraph = event.getModifierState('AltGraph');
	const isPlain = isAltGraph || !(altKey || ctrlKey || metaKey);

	if (key === 'Dead') return isPlain;
	if ([...key].length === 1 && isPlain) return true;

	return (
		(ctrlKey || metaKey) &&
		!(ctrlKey && metaKey) &&
		!altKey &&
		key.toLowerCase() === 'v'
	);
};

/**
 * Whether what is written goes to the terminal instead of where the keyboard is.
 *
 * @param event - the key
 * @param at - what has the keyboard
 *
 * @returns whether it does
 */
export const isForTerminal = (event: TypedKey, at: Element | null) => {
	if (event.defaultPrevented || event.isComposing || !isWriting(event))
		return false;
	// a window over the app, or a menu, is answered first
	if (at?.ownerDocument.querySelector('dialog[open], [role="menu"]'))
		return false;
	if (!at || at.matches('body, html')) return true;
	if (at.closest(READ_ONLY)) return true;
	if (at.closest(TAKES_LETTERS)) return false;

	return event.key !== ' ' || !at.matches(PRESSED_BY_SPACE);
};
