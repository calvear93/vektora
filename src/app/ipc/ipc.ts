import { type Ipc } from './ipc.model.ts';
import { createTauriIpc } from './ipc.tauri.ts';

/** Whether the page runs inside the app, and not in a plain browser. */
export const isTauri = () => '__TAURI_INTERNALS__' in globalThis;

let current: Ipc | undefined;
let create = createTauriIpc;

/**
 * The bridge to the core: the real one inside the app, an imitation in a browser.
 *
 * @returns the bridge
 */
export const ipc = (): Ipc => {
	current ??= create();

	return current;
};

/**
 * Gets the bridge ready before anything asks for it. The imitation of a browser is only
 * read where there is no app.
 */
export const prepareIpc = async () => {
	if (isTauri()) return;

	create = (await import('./ipc.browser.ts')).createBrowserIpc;
};

/**
 * Replaces the bridge: a spec gives its own.
 *
 * @param replacement - the bridge to use; none, the default one again
 */
export const setIpc = (replacement?: Ipc) => {
	current = replacement;
};
