/*
 * What the screen of Claude Code tells that its hooks do not: that it is ready again
 * after the person interrupted it, that something is being written to it, and the mode
 * of permissions it was just put in. It is read from the terminal, as a person would:
 * what is not recognised is not told, and the hooks go on saying the rest.
 */

import { type AgentActivity } from '../../../ipc/ipc.model.ts';
import { pickerOn } from './session-picker.model.ts';

/** A row of a terminal. */
export interface ScreenRow {
	/** Its text without what is dimmed: a hint in an empty prompt is. */
	firm: string;
	text: string;
}

/** What starts the line a person writes to Claude in, at the very edge. */
const PROMPT = '❯';

/** What its title starts with while it waits for a prompt; a spinner while it works. */
const RESTING = '✳';

/**
 * The spinner its title starts with while it works. Each version of Claude has had its own
 * (`⠐`, `◐`): a shape of those blocks, the one of a rest left out.
 */
const WORKING = /^(?!✳)[·\u25a0-\u25ff\u2720-\u274b\u2800-\u28ff]\s/u;

/** The modes, by what the line under the prompt says. */
const MODES: ReadonlyArray<[RegExp, string]> = [
	[/\bplan mode on\b/iu, 'plan'],
	[/\baccept edits on\b/iu, 'acceptEdits'],
	[/\bauto mode on\b/iu, 'auto'],
	[/\bmanual mode on\b/iu, 'manual'],
	[/\bbypass permissions on\b/iu, 'bypassPermissions'],
];

/**
 * The mode of permissions a row says.
 *
 * @param text - the row
 *
 * @returns the mode; nothing when it says none that is known
 */
export const modeIn = (text: string) =>
	MODES.find(([said]) => said.test(text))?.[1];

const promptRow = (rows: readonly ScreenRow[]) =>
	rows.findLast(({ text }) => text.startsWith(PROMPT));

/**
 * Whether a list to choose from has taken the place of the prompt: a permission, a
 * question. What is typed then answers it.
 *
 * @param rows - the rows on show
 *
 * @returns whether something is being asked
 */
export const isAsking = (rows: readonly ScreenRow[]) =>
	rows.some(({ text }) => /^\s+❯\s+\d+\.\s/u.test(text));

/**
 * Whether Claude waits for what to do next: its title rests and its prompt is there.
 * A question of its own takes the place of the prompt, and what was said before, still on
 * show, is written as the prompt is.
 *
 * @param title - the title of its terminal
 * @param rows - the rows on show
 *
 * @returns whether it is ready
 */
export const isResting = (title: string, rows: readonly ScreenRow[]) =>
	title.startsWith(RESTING) &&
	!isAsking(rows) &&
	promptRow(rows) !== undefined;

/**
 * Whether something is written in the prompt and not sent.
 *
 * @param rows - the rows on show
 *
 * @returns whether there is a draft
 */
export const hasDraft = (rows: readonly ScreenRow[]) =>
	(promptRow(rows)?.firm.slice(PROMPT.length).trim() ?? '') !== '';

/**
 * Whether what is asked is a permission: Claude always words it the same way.
 *
 * @param rows - the rows on show
 *
 * @returns whether leave is asked for; a question of its own is not that
 */
export const asksLeave = (rows: readonly ScreenRow[]) =>
	isAsking(rows) &&
	rows.some(({ text }) => /^\s*Do you want to\b/u.test(text));

/**
 * What Claude is at, by its screen: it is all there is of one opened by hand without the
 * plugin of the app.
 *
 * @param title - the title of its terminal
 * @param rows - the rows on show
 *
 * @returns what it is at; nothing when the screen does not say
 */
export const activityOn = (
	title: string,
	rows: readonly ScreenRow[],
): AgentActivity | undefined => {
	// one of its lists the person opened, or the app: it asks nothing
	if (pickerOn(rows)) return undefined;
	if (isAsking(rows)) return 'waiting';
	if (WORKING.test(title)) return 'working';

	return isResting(title, rows) ? 'idle' : undefined;
};

/**
 * The mode of permissions the screen says.
 *
 * @param rows - the rows on show
 *
 * @returns the mode; nothing when it says none that is known
 */
export const modeOn = (rows: readonly ScreenRow[]) => {
	const at = rows.findLastIndex(({ text }) => text.startsWith(PROMPT));

	if (at === -1) return undefined;

	const under = rows.slice(at + 1).map(({ text }) => text);

	return MODES.find(([said]) => under.some((text) => said.test(text)))?.[1];
};

/** The line its name is in as it starts: what is over it is of another session. */
const HEADER = /\bClaude Code v\d/u;

/** What it answers to `/model` and to `/effort`. */
const MODEL_SET = /^\s*⎿\s+set model to (?<value>fable|haiku|opus|sonnet)\b[^·]*/iu;
const EFFORT_SET = /^\s*⎿\s+set effort level to (?<value>\w+)\b[^:]*/iu;

/** The effort it is in, at the end of the row over its box for a moment. */
const EFFORT_NOW = /^\s+\S\s(?<value>\w+)\s·\s\/effort\s*$/u;

/** Something it says of what it runs with. */
export interface SaidOnScreen {
	value: string;
	/** The words that say it: the same words are the same change. None for what is so now. */
	said?: string;
}

/** The last time this session said something in its conversation. */
const lastSaid = (
	rows: readonly ScreenRow[],
	words: RegExp,
): SaidOnScreen | undefined => {
	const end = rows.findLastIndex(({ text }) => text.startsWith(PROMPT));
	const start = rows.findLastIndex(({ text }) => HEADER.test(text));
	const found = rows
		.slice(start + 1, Math.max(end, 0))
		.findLast(({ text }) => words.test(text));
	const said = found && words.exec(found.text);

	return said?.groups
		? { said: said[0].trim(), value: said.groups.value.toLowerCase() }
		: undefined;
};

/**
 * How hard Claude says it thinks: over its box as it starts and when that changes, and in
 * its answer to `/effort`.
 *
 * @param rows - the rows on show
 *
 * @returns the effort, and the words that say it; nothing when it says none
 */
export const effortOn = (
	rows: readonly ScreenRow[],
): SaidOnScreen | undefined => {
	const at = rows.findLastIndex(({ text }) => text.startsWith(PROMPT));
	const now =
		at > 1 ? EFFORT_NOW.exec(rows[at - 2]!.text)?.groups?.value : undefined;

	return now ? { value: now } : lastSaid(rows, EFFORT_SET);
};

/** What it says under the prompt when it changes its model by itself. */
const SWITCHED = /\bswitched to (?<value>fable|haiku|opus|sonnet)\b[^·]*/iu;

/**
 * The model Claude says it went to: by itself, as after a message it would not answer
 * with the one it had, which is said under the prompt; or because it was told to with
 * `/model`, which it answers in the conversation. Not every Claude tells it otherwise
 * before its turn ends.
 *
 * @param rows - the rows on show
 *
 * @returns the model, and the words that say it: the same words are the same change.
 * Nothing when it says none
 */
export const modelOn = (
	rows: readonly ScreenRow[],
): SaidOnScreen | undefined => {
	const at = rows.findLastIndex(({ text }) => text.startsWith(PROMPT));

	if (at === -1) return undefined;

	for (const { text } of rows.slice(at + 1)) {
		const found = SWITCHED.exec(text);

		if (found?.groups)
			return {
				said: found[0].trim(),
				value: found.groups.value.toLowerCase(),
			};
	}

	return lastSaid(rows, MODEL_SET);
};

/** What a line under its name says as it starts: the model, and how hard it thinks. */
const RUNS_WITH =
	/\b(?<model>fable|haiku|opus|sonnet)\b.*? with (?<effort>\w+) effort\b/iu;

/**
 * What Claude says it runs with, while the lines it starts with are on show.
 *
 * @param rows - the rows on show
 *
 * @returns the model and the effort; nothing when they are not there
 */
export const runsWith = (rows: readonly ScreenRow[]) => {
	const found = rows
		.map(({ text }) => RUNS_WITH.exec(text)?.groups)
		.find((said) => said !== undefined);

	return found && { effort: found.effort, model: found.model.toLowerCase() };
};

/**
 * What the title of a terminal of Claude is about, without the mark it starts with.
 *
 * @param title - the title
 *
 * @returns its words; the title, when it is only the mark
 */
export const nameInTitle = (title: string) =>
	(title.startsWith(RESTING) || WORKING.test(title)
		? title.slice(1).trim()
		: title) || title;

/**
 * Whether two titles differ only in how far their spinner turned, which Claude does ten
 * times a second: it is about the same, and still at work.
 *
 * @param before - the title until now
 * @param after - the one it gives
 *
 * @returns whether nothing is told by the new one
 */
export const isSameWork = (before: string, after: string) =>
	WORKING.test(before) &&
	WORKING.test(after) &&
	before.slice(1) === after.slice(1);

/**
 * Whether a terminal runs Claude, by the title its program gives it: its name as it
 * starts, and then what it is about after a mark, which spins while it works.
 *
 * @param title - the title
 * @param wasClaude - whether it ran Claude until now
 *
 * @returns whether it does
 */
export const runsClaude = (title: string, wasClaude: boolean) =>
	/^claude(?: code)?$/iu.test(title) ||
	title.startsWith(RESTING) ||
	(wasClaude && WORKING.test(title));
