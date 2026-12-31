import { getSession } from './terminal.registry.ts';

/** How long a terminal is waited for, and how often it is looked at, in milliseconds. */
const START = { every: 50, most: 8000 };

/**
 * Types something in a terminal that was just opened: what is written before its shell is
 * there waits for it.
 *
 * @param paneId - the pane of the terminal
 * @param text - what is typed
 *
 * @returns whether there was a terminal to type it in
 */
export const typeOnceOpen = async (paneId: string, text: string) => {
	for (
		let waited = 0;
		!getSession(paneId) && waited < START.most;
		waited += START.every
	)
		await new Promise((resolve) => {
			setTimeout(resolve, START.every);
		});

	const session = getSession(paneId);

	session?.type(text);

	return session !== undefined;
};
