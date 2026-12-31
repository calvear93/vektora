import { fold } from '#libs/ui-core';
import { type Prompt } from '../../ipc/ipc.model.ts';
import { type TerminalMatch } from '../terminal/terminal-search.model.ts';
import { type PromptScope } from './prompts.store.ts';

/** Where the person is: what narrows the list. */
export interface PromptPlace {
	/** The folder of the current terminal. */
	cwd?: string;
	/** The session of its agent, as its tool names it. */
	session?: string;
}

/** One spelling of a folder. */
const spelled = (path: string) => {
	const plain = path.replaceAll('\\', '/').toLowerCase();

	return plain.endsWith('/') ? plain.slice(0, -1) : plain;
};

/**
 * The prompts of a place that have some words, wherever and in any order, accents and
 * case aside.
 *
 * @param prompts - all of them
 * @param query - the words
 * @param scope - which ones: of the session, of the folder or all
 * @param place - where the person is
 *
 * @returns those
 */
export const findPrompts = (
	prompts: readonly Prompt[],
	query: string,
	scope: PromptScope,
	{ cwd = '', session = '' }: PromptPlace,
) => {
	const words = fold(query).split(/\s+/u).filter(Boolean);
	const folder = spelled(cwd);

	return prompts.filter((prompt) => {
		if (scope === 'session' && prompt.session !== session) return false;
		if (scope === 'folder' && spelled(prompt.cwd) !== folder) return false;

		const text = fold(prompt.text);

		return words.every((word) => text.includes(word));
	});
};

/** A row of the list: a message, or the day that the ones after it were said. */
export type PromptRow = Prompt | { day: string };

/**
 * The messages with the day of each group before it.
 *
 * @param prompts - the messages, the last first
 * @param nameOf - what a day is called
 *
 * @returns the rows
 */
export const byDay = (
	prompts: readonly Prompt[],
	nameOf: (at: Date) => string,
): PromptRow[] => {
	const rows: PromptRow[] = [];
	let last = '';

	for (const prompt of prompts) {
		const day = nameOf(new Date(prompt.at));

		if (day !== last) rows.push({ day });
		last = day;
		rows.push(prompt);
	}

	return rows;
};

/** How much of a prompt is looked for in a terminal: its tool breaks it in lines. */
const SOUGHT = 32;

/**
 * What is looked for in a terminal to go to where something was asked.
 *
 * @param text - the prompt
 *
 * @returns the start of its first line, up to a whole word
 */
export const soughtOf = (text: string) => {
	const line = text.trim().split('\n', 1)[0] ?? '';

	if (line.length <= SOUGHT) return line.trim();

	const cut = line.slice(0, SOUGHT);
	const end = cut.lastIndexOf(' ');

	return (end > SOUGHT / 2 ? cut.slice(0, end) : cut).trim();
};

/**
 * Where a prompt was sent, among the lines that have its words: the one that its tool
 * marks as said by the person, or else the last.
 *
 * @param matches - the lines, the last written first
 *
 * @returns the line; nothing when it is not there any more
 */
export const placeOf = (matches: readonly TerminalMatch[]) =>
	matches.find(({ text }) => /^[>›❯]\s/u.test(text)) ?? matches.at(0);
