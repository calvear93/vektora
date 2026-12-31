import { ipc } from '../../ipc/ipc.ts';
import { type Adoption, type TerminalSession } from './terminal.session.ts';

/*
 * The terminals that are alive, by the id of their pane. They outlive the React
 * components that show them: switching tabs unmounts a view, not its terminal.
 */

const sessions = new Map<string, TerminalSession>();
/** The pane of each process of the core. */
const panes = new Map<number, string>();
let isListening = false;

const listen = () => {
	if (isListening) return;

	isListening = true;
	void ipc().onPtyExit(({ id, code }) => {
		const paneId = panes.get(id);

		panes.delete(id);
		if (paneId) sessions.get(paneId)?.exited(code);
	});
};

/**
 * The terminal of a pane, created the first time it is asked for.
 *
 * @param paneId - the pane
 * @param create - makes its terminal
 *
 * @returns the terminal
 */
export const acquireSession = (
	paneId: string,
	create: () => TerminalSession,
) => {
	let session = sessions.get(paneId);

	if (!session) {
		listen();
		session = create();
		session.onStarted = (ptyId) => panes.set(ptyId, paneId);
		sessions.set(paneId, session);
	}

	return session;
};

/**
 * The terminal of a pane, when it has one.
 *
 * @param paneId - the pane
 *
 * @returns the terminal
 */
/** What waits for a pane that came from another window: its process and its screen. */
const adoptions = new Map<string, Adoption>();

/**
 * Leaves a process and its screen for the terminal of a pane to take when it starts.
 *
 * @param paneId - the pane
 * @param adoption - the process and the screen
 */
export const adoptSession = (paneId: string, adoption: Adoption) => {
	adoptions.set(paneId, adoption);
};

/**
 * What was left for the terminal of a pane; given once.
 *
 * @param paneId - the pane
 *
 * @returns the process and the screen; nothing for a terminal that starts its own
 */
export const takeAdoption = (paneId: string) => {
	const adoption = adoptions.get(paneId);

	adoptions.delete(paneId);

	return adoption;
};

/**
 * Lets go of the terminal of a pane without ending its process, for another window.
 *
 * @param paneId - the pane
 *
 * @returns its process and its screen; nothing when it never had a terminal
 */
export const releaseSession = (paneId: string) => {
	const session = sessions.get(paneId);

	if (!session) return Promise.resolve(undefined);

	if (session.pty !== undefined) panes.delete(session.pty);
	sessions.delete(paneId);

	return session.release();
};

export const getSession = (paneId: string) => sessions.get(paneId);

/**
 * The pane a terminal of the core is shown in.
 *
 * @param ptyId - the terminal, as the core names it
 *
 * @returns the pane; none when no pane of this window shows it
 */
export const paneOfPty = (ptyId: number) => panes.get(ptyId);

/**
 * Every terminal that is alive.
 *
 * @returns the terminals
 */
export const allSessions = () => [...sessions.values()];

/**
 * Ends the terminal of a pane: its process and its screen.
 *
 * @param paneId - the pane
 */
export const disposeSession = (paneId: string) => {
	const session = sessions.get(paneId);

	if (!session) return;

	if (session.pty !== undefined) panes.delete(session.pty);
	session.dispose();
	sessions.delete(paneId);
};

// a check of the app reads what the terminals show: a WebGL screen has no text in the
// page. It tells the page nothing it does not already hold
Object.assign(globalThis, {
	/** How many rows each one shows: where a text is on the page. */
	__vektoraRows: () =>
		[...sessions.values()].map((session) => session.screen().rows.length),
	__vektoraTerminals: () =>
		Object.fromEntries(
			[...sessions].map(([paneId, session]) => [paneId, session.text()]),
		),
});
