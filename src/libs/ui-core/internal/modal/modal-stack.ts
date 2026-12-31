/*
 * The modal dialogs on show, the one on top last. What has to be seen and pressed
 * while a modal is open (the toasts) is drawn inside that one: outside of it the page
 * is inert, and nothing of the page gets over the top layer a modal lives in.
 */

let shown: readonly HTMLDialogElement[] = [];
const listeners = new Set<() => void>();

const tell = (next: readonly HTMLDialogElement[]) => {
	shown = next;

	for (const listener of listeners) listener();
};

/**
 * Tells that a modal is on show, over the ones that already were.
 *
 * @param node - its dialog
 *
 * @returns what tells that it is no longer on show
 */
export const enterModal = (node: HTMLDialogElement) => {
	tell([...shown.filter((other) => other !== node), node]);

	return () => tell(shown.filter((other) => other !== node));
};

/**
 * Follows the modals that are on show.
 *
 * @param listener - called when one opens or closes
 *
 * @returns what stops following
 */
export const subscribeModals = (listener: () => void) => {
	listeners.add(listener);

	return () => {
		listeners.delete(listener);
	};
};

/**
 * The modal on top of the others.
 *
 * @returns its dialog; nothing when no modal is on show
 */
export const topModal = () => shown.at(-1) ?? null;
