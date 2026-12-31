/*
 * What is listed with what the person asked is not all theirs: the reports of the
 * subagents and some notes of Claude start a turn as a message does. Which is which is
 * told by how each begins, so what was kept before is told apart too.
 */

import { type Prompt } from '../../ipc/ipc.model.ts';

/** Who a message is from, or what it is. */
export type PromptKind = 'agent' | 'claude' | 'command' | 'person' | 'system';

/** The kinds, in the order they are offered. */
export const PROMPT_KINDS: readonly PromptKind[] = [
	'person',
	'claude',
	'agent',
	'command',
	'system',
];

const REPORT = /^\s*<agent-message\b[^>]*>/u;

/** What Claude writes for itself: its tags, and its notes in brackets. */
const NOTE =
	/^\s*(?:<(?:bash-|command-|local-command-|system-reminder|task-notification)|\[(?:Request interrupted|SYSTEM NOTIFICATION))/u;

/** A command of Claude, or one of the shell given with `!`. A path is not one. */
const COMMAND = /^\s*(?:\/[a-z][\w\-:]*(?:\s|$)|!\s*[\w./~])/iu;

/**
 * What a message is, by how it begins.
 *
 * @param text - the message
 *
 * @returns its kind
 */
export const promptKind = (text: string): PromptKind => {
	if (REPORT.test(text)) return 'agent';
	if (NOTE.test(text)) return 'system';

	return COMMAND.test(text) ? 'command' : 'person';
};

/**
 * What one of the list is: what Claude said is told by who said it, however it begins.
 *
 * @param prompt - the message
 *
 * @returns its kind
 */
export const kindOf = ({
	isReply,
	text,
}: Pick<Prompt, 'isReply' | 'text'>): PromptKind =>
	isReply ? 'claude' : promptKind(text);

/** What a report says before it starts, of who may trust it: it is for Claude. */
const FRAME = /^\[Subagent hand-back\][^\n]*\n/u;

const PASTED = /^<\/?pasted_content\b[^>]*>\n?/gmu;

/**
 * A message as the person reads it: without the tags it was wrapped in for Claude.
 *
 * @param text - the message
 *
 * @returns its words
 */
export const promptWords = (text: string) => {
	if (promptKind(text) !== 'agent')
		return text.replaceAll(PASTED, '').trim() || text;

	const lines = text
		.replace(REPORT, '')
		.replace(/<\/agent-message>\s*$/u, '')
		.trim()
		.replace(FRAME, '')
		.split('\n');
	// it is given with every line two spaces in
	const isIn = lines.every((line) => /^(?: {2}|\s*$)/u.test(line));

	return lines
		.map((line) => (isIn ? line.slice(2) : line))
		.join('\n')
		.trim();
};

/**
 * What a message is called in a list: its first line, without the marks of Markdown.
 *
 * @param text - the message
 * @param isPage - whether it is written in Markdown
 *
 * @returns a line
 */
export const promptTitle = (
	text: string,
	isPage = promptKind(text) === 'agent',
) => {
	const line =
		promptWords(text)
			.split('\n')
			.find((one) => one.trim() !== '') ?? '';

	return isPage
		? line.replaceAll(/^\s*(?:#+|[*\->])\s+|\*\*|`/gu, '').trim()
		: line.trim();
};
