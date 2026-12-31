import { getSession } from '../../terminal/terminal.registry.ts';
import { insertedText } from '../../terminal/insert.model.ts';
import { hasDraft, isAsking, modeOn } from './claude-screen.model.ts';
import { pickHere } from './session-picker.keys.ts';

/** Ctrl+S: Claude puts what is written aside, and brings it back when pressed again. */
const STASH = '\u0013';

/** How long after a line is typed to an agent the key that sends it is. */
const SEND_DELAY = 150;

/** How long a tool is given to take what was sent before the next thing is typed. */
const SETTLE_DELAY = 350;

const wait = (ms: number) =>
	new Promise<void>((done) => {
		setTimeout(done, ms);
	});

/** How often it is looked at whether it still asks. */
const LOOKS_EVERY = 300;

const rowsOf = (paneId: string) => getSession(paneId)?.screen().rows ?? [];

/**
 * Waits for an agent that asks something: a key typed then would answer it.
 *
 * @param paneId - the pane of the agent
 *
 * @returns whether it is still there
 */
const untilFree = async (paneId: string) => {
	while (isAsking(rowsOf(paneId))) await wait(LOOKS_EVERY);

	return getSession(paneId) !== undefined;
};

/* what is being typed in each terminal: the next thing waits for it to be sent */
const typing = new Map<string, Promise<void>>();

const after = (paneId: string, run: () => Promise<void>) => {
	const turn = (typing.get(paneId) ?? Promise.resolve()).then(run, run);

	typing.set(paneId, turn);

	return turn;
};

/** Types a line and, after a moment, the key that sends it. */
const sendLine = async (paneId: string, line: string) => {
	// it may come from a page or a file: only its text is typed
	getSession(paneId)?.type(insertedText(line, false));
	await wait(SEND_DELAY);
	// it may have asked something meanwhile
	if (!isAsking(rowsOf(paneId))) getSession(paneId)?.type('\r');
	await wait(SETTLE_DELAY);
};

/**
 * Does something in the box of an agent with what the person was writing put aside: it
 * would be added to it, and all of it sent.
 */
const besideDraft = async (paneId: string, run: () => Promise<void>) => {
	const isWritten = hasDraft(rowsOf(paneId));

	if (isWritten) {
		getSession(paneId)?.type(STASH);
		await wait(SEND_DELAY);
	}

	await run();

	// Claude brings it back by itself once a line is sent; if it did not, the same key
	// does. Never over something it asks
	if (
		isWritten &&
		!isAsking(rowsOf(paneId)) &&
		!hasDraft(rowsOf(paneId))
	)
		getSession(paneId)?.type(STASH);
};

/**
 * Types a line in the terminal of an agent and sends it. The line goes first and the
 * key that sends it after a moment: a tool takes text that comes with its line break
 * as something pasted. Lines asked for one after the other are sent one by one. What
 * the person was writing is put aside meanwhile, and brought back.
 *
 * @param paneId - the pane of the agent
 * @param line - the line, with no line break
 *
 * @returns whether there was a terminal to type it in
 */
export const typeLine = (paneId: string, line: string) => {
	if (!getSession(paneId)) return false;

	void after(paneId, async () => {
		if (await untilFree(paneId))
			await besideDraft(paneId, () => sendLine(paneId, line));
	});

	return true;
};

/** What a session is changed to, and the line that changes every new one too. */
export interface SessionChange {
	kind: 'effort' | 'model';
	line: string;
	value: string;
}

/**
 * Changes the model or the effort of one session of Claude, and of no other: from its own
 * list, which is asked for with the command alone. A Claude whose list has no way to do
 * it is told with the whole line, which its new sessions start with too.
 *
 * @param paneId - the pane of the agent
 * @param change - what to change
 *
 * @returns whether it was changed: `here` alone, for `all` the new ones too, or `no`
 */
export const changeSession = async (
	paneId: string,
	{ kind, line, value }: SessionChange,
): Promise<'all' | 'here' | 'no'> => {
	let done: 'all' | 'here' | 'no' = 'no';

	await after(paneId, async () => {
		if (!(await untilFree(paneId))) return;

		await besideDraft(paneId, async () => {
			await sendLine(paneId, `/${kind}`);

			const picked = await pickHere(
				{
					read: () => rowsOf(paneId),
					send: (keys) => getSession(paneId)?.type(keys),
				},
				kind,
				value,
			);

			if (picked === 'chosen') done = 'here';
			if (picked === 'no') {
				await sendLine(paneId, line);
				done = 'all';
			}
			await wait(SETTLE_DELAY);
		});
	});

	return done;
};

/**
 * Leaves a text written where the person writes to an agent, for them to complete, and
 * gives them the keyboard. It is typed and not pasted, so a command is taken as one.
 *
 * @param paneId - the pane of the agent
 * @param text - the text, with no line break
 */
export const leaveWritten = (paneId: string, text: string) => {
	void after(paneId, async () => {
		if (!(await untilFree(paneId))) return;

		getSession(paneId)?.type(insertedText(`${text} `, false));
		getSession(paneId)?.focus();
	});
};

/** How long a tool takes a pasted text in, for each thousand letters of it. */
const PASTE_DELAY = 60;

/**
 * Sends a message to an agent, in as many lines as it has: it is left written as a
 * pasted text, and then the key that sends it is pressed. Nothing is sent while the agent
 * asks something, as that key would answer it. What the person was writing in the
 * terminal is put aside meanwhile, and brought back.
 *
 * @param paneId - the pane of the agent
 * @param message - the message
 *
 * @returns whether it is on its way, or why not
 */
export const sendMessage = (
	paneId: string,
	message: string,
): 'asking' | 'gone' | 'sent' => {
	const rowsNow = () => rowsOf(paneId);

	if (!getSession(paneId)) return 'gone';
	if (isAsking(rowsNow())) return 'asking';
	// a command is typed: pasted, it would be a text that starts with a slash
	if (/^\/\S[^\n]*$/u.test(message)) {
		typeLine(paneId, message.trimEnd());

		return 'sent';
	}

	void after(paneId, async () => {
		if (!(await untilFree(paneId))) return;

		const isWritten = hasDraft(rowsNow());

		if (isWritten) {
			getSession(paneId)?.type(STASH);
			await wait(SEND_DELAY);
		}

		getSession(paneId)?.insert(message);
		await wait(SEND_DELAY + (message.length / 1000) * PASTE_DELAY);
		// it may have asked something meanwhile
		if (!isAsking(rowsNow())) getSession(paneId)?.type('\r');
		await wait(SETTLE_DELAY);

		if (isWritten && !hasDraft(rowsNow())) getSession(paneId)?.type(STASH);
	});

	return 'sent';
};

/**
 * Types keys in the terminal of an agent as they are, with nothing after them.
 *
 * @param paneId - the pane of the agent
 * @param keys - the keys
 */
export const typeKeys = (paneId: string, keys: string) => {
	void after(paneId, async () => {
		getSession(paneId)?.type(keys);
		await wait(SETTLE_DELAY);
	});
};

/** How many modes are gone through at most: more than there are. */
const MODES_MAX = 8;

/**
 * Puts the agent of a terminal in a mode of permissions: the key that goes to the next
 * one is typed until its screen says it is there. Where the screen says nothing it is
 * typed once.
 *
 * @param paneId - the pane of the agent
 * @param keys - what goes to the next mode
 * @param wanted - the mode
 *
 * @returns the mode it is in; nothing when it is not known
 */
export const reachMode = async (
	paneId: string,
	keys: string,
	wanted: string,
) => {
	const now = () => modeOn(getSession(paneId)?.screen().rows ?? []);
	let mode = now();

	if (mode === undefined) typeKeys(paneId, keys);

	for (
		let tries = 0;
		mode !== undefined && mode !== wanted && tries < MODES_MAX;
		tries++
	) {
		typeKeys(paneId, keys);
		await typing.get(paneId);
		mode = now();
	}

	return mode;
};
