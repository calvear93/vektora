/*
 * Goes through the list of conversations of Claude Code with keys. The screen is read
 * after each step: Enter is only sent with the cursor on the one that was chosen.
 */

import {
	type ClaudeSessionRow,
	type ClaudeSessions,
	isSameRow,
	isSameSessions,
	searchedText,
} from './claude-sessions.model.ts';

/** What the list is read from and written to. */
export interface SessionsScreen {
	read: () => ClaudeSessions | undefined;
	send: (keys: string) => void;
}

const UP = '\u001B[A';
const DOWN = '\u001B[B';
const ERASE = '\u007F';
const ESCAPE = '\u001B';
const EVERYWHERE = '\u0001';
const OF_BRANCH = '\u0002';

/** How long the screen is waited for after a key, and how often it is read. */
const WAITS = 900;
const LOOKS = 40;
/** How many times the cursor is corrected before leaving it. */
const TRIES = 6;

const sleep = (ms: number) =>
	new Promise<void>((done) => {
		setTimeout(done, ms);
	});

/** Reads until the screen is as it is waited for, or for as long as it is waited. */
const until = async (
	{ read }: SessionsScreen,
	isReady: (now: ClaudeSessions | undefined) => boolean,
) => {
	const end = performance.now() + WAITS;
	let now = read();

	while (!isReady(now) && performance.now() < end) {
		await sleep(LOOKS);
		now = read();
	}

	return now;
};

/** The list with the keys in it: while something is searched they are not. */
const listed = (screen: SessionsScreen) => {
	const now = screen.read();

	if (!now || now.isListed || now.rows.length === 0)
		return Promise.resolve(now);

	screen.send(DOWN);

	return until(screen, (then) => then === undefined || then.isListed);
};

/**
 * Goes on with a conversation.
 *
 * @param screen - the screen of Claude
 * @param wanted - the one that was chosen
 *
 * @returns whether it was; it is not when it is no longer there
 */
export const resumeSession = async (
	screen: SessionsScreen,
	wanted: ClaudeSessionRow,
) => {
	let now = await listed(screen);

	for (let tries = 0; tries < TRIES && now?.isListed; tries++) {
		const from = now.rows.findIndex(({ isCurrent }) => isCurrent);
		const to = now.rows.findIndex((row) => isSameRow(row, wanted));

		if (from === -1 || to === -1) return false;
		if (from === to) {
			screen.send('\r');

			return true;
		}

		screen.send((to > from ? DOWN : UP).repeat(Math.abs(to - from)));
		now = await until(
			screen,
			(then) =>
				then?.rows.some(
					(row) => row.isCurrent && isSameRow(row, wanted),
				) ?? true,
		);
	}

	return false;
};

/**
 * Searches among the conversations.
 *
 * @param screen - the screen of Claude
 * @param text - what is searched; nothing for all of them
 */
export const searchSessions = async (screen: SessionsScreen, text: string) => {
	const now = screen.read();
	const wanted = searchedText(text);

	if (!now) return;

	const { isListed, query } = now;
	let same = 0;

	while (same < query.length && query[same] === wanted[same]) same += 1;

	const erased = [...query.slice(same)].length;
	const typed = wanted.slice(same);

	if (erased === 0 && typed.trim() === '') return;

	// in the list only a letter goes to what is searched: neither erasing nor a space
	screen.send(
		(isListed ? `x${ERASE}` : '') + ERASE.repeat(erased) + typed,
	);
	await until(
		screen,
		(then) => then === undefined || then.query === wanted.trim(),
	);
};

/**
 * Brings the ones that do not fit.
 *
 * @param screen - the screen of Claude
 * @param way - towards the end, or the start
 */
export const moveSessions = async (
	screen: SessionsScreen,
	way: 'down' | 'up',
) => {
	const now = await listed(screen);

	if (!now?.isListed) return;

	const from = now.rows.findIndex(({ isCurrent }) => isCurrent);
	const page = Math.max(now.rows.length - 1, 1);
	const isDown = way === 'down';
	const steps = isDown
		? now.rows.length - 1 - from + Math.min(page, now.below)
		: from + Math.min(page, now.above);

	if (from === -1 || steps <= 0) return;

	screen.send((isDown ? DOWN : UP).repeat(steps));
	await until(screen, (then) => !isSameSessions(now, then));
};

/** Shows the ones of every project, or only of this branch; or no longer. */
export const toggleSessions = async (
	screen: SessionsScreen,
	what: 'branch' | 'everywhere',
) => {
	const now = await listed(screen);

	if (!now) return;

	screen.send(what === 'branch' ? OF_BRANCH : EVERYWHERE);
	await until(screen, (then) => !isSameSessions(now, then));
};

/** Leaves the list: what is searched goes first, and then the list itself. */
export const leaveSessions = async (screen: SessionsScreen) => {
	for (let tries = 0; tries < 3; tries++) {
		const now = screen.read();

		if (!now) return;

		screen.send(ESCAPE);
		await until(screen, (then) => !isSameSessions(now, then));
	}
};
