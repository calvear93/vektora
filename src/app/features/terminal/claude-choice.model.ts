/*
 * What Claude Code asks by itself, with a list to choose from in the place of its box:
 * whether to go to another model and read all of the conversation again, whether a folder
 * is trusted, a permission whose hook did not come. It tells no program that it asks, so
 * it is read from the screen, by its shape and not by its words. What is not exactly that
 * is left alone: the question is still there, in the terminal.
 */

import { type ScreenRow } from './claude-survey.model.ts';

/** A way to answer, and the number that chooses it. */
export interface ChoiceOption {
	key: string;
	label: string;
}

export interface ClaudeChoice {
	/** What is said with the question, a line for each row that was not cut. */
	detail: string[];
	options: ChoiceOption[];
	title: string;
}

/** The line it draws over what it asks. */
const RULE = /^\s*[─▔]{10,}/u;

/** `❯ 1. Yes`, or `  2. No` for the ones that are not under the cursor. */
const OPTION = /^ *(?<cursor>❯ *)?(?<key>\d)\. +(?<label>\S.*)$/u;

/** What it says under a list that waits: how to leave it. */
const LEAVES = /\besc to (?:cancel|exit|go back|reject)\b/iu;

/** A list that is also gone along with the arrows, or in which several are marked. */
const ADJUSTS = /[←→]|\bto adjust\b|\bspace to\b/iu;
const MARKED = /^\[[ x✓✔]?\]/iu;

/** What it says under an option of how to press it: it is no part of the answer. */
const HINT = /^shift\+tab to\b/iu;

/** What it always tells a hook too: a plan to approve, a permission. */
const TOLD = /^(?:do you want to\b|would you like to proceed\?)/iu;

/** The list of all the models: the bar under the terminal does the same. */
const PICKER = /^select model\b/iu;

/** Under how many rows of its rule a question may be. */
const REACH = 40;

/** The options of a list that ends before a row, the first one on top. */
const optionsOf = (rows: readonly string[], from: number) => {
	const options: ChoiceOption[] = [];
	let hasCursor = false;
	let column = 0;
	let end = from;

	for (; end < rows.length; end++) {
		const row = rows[end]!;
		const found = OPTION.exec(row)?.groups;

		if (found && found.key === String(options.length + 1)) {
			hasCursor ||= found.cursor !== undefined;
			column = row.indexOf(found.label!);
			options.push({ key: found.key, label: found.label!.trim() });
		} else if (
			// what did not fit goes on in the next row, under its first word
			options.length > 0 &&
			row.trim() !== '' &&
			row.search(/\S/u) === column
		) {
			if (!HINT.test(row.trim()))
				options.at(-1)!.label += ` ${row.trim()}`;
		} else break;
	}

	return { end, hasCursor, options };
};

/** Rows as they were before the terminal cut them: one that starts a sentence is new. */
const paragraphs = (rows: readonly string[]) => {
	const lines: string[] = [];
	let isNew = true;

	for (const row of rows) {
		const text = row.trim();

		if (text === '') isNew = true;
		else if (isNew || /^[\d\p{Lu}\-./~•]/u.test(text)) {
			lines.push(text);
			isNew = false;
		} else lines[lines.length - 1] += ` ${text}`;
	}

	return lines;
};

/**
 * What Claude Code asks with a list on the screen, when it does.
 *
 * @param rows - the rows on show
 *
 * @returns the question and its options; nothing when it asks nothing, or in a way that
 * is not answered with a number
 */
export const choiceOn = (
	rows: readonly ScreenRow[],
): ClaudeChoice | undefined => {
	const texts = rows.map(({ text }) => text);
	// the last list there is: one of before was answered
	const first = texts.findLastIndex((text) => OPTION.exec(text)?.groups?.key === '1');

	if (first < 1) return undefined;

	const { end, hasCursor, options } = optionsOf(texts, first);
	const foot = texts.slice(end).filter((text) => text.trim() !== '');
	const rule = texts.findLastIndex(
		(text, at) => at < first && RULE.test(text),
	);

	if (
		!hasCursor ||
		options.length < 2 ||
		rule === -1 ||
		first - rule > REACH ||
		// with its box under it, it is something that was said
		foot.length > 3 ||
		foot.some((text) => text.startsWith('❯') || RULE.test(text)) ||
		!foot.some((text) => LEAVES.test(text)) ||
		foot.some((text) => ADJUSTS.test(text)) ||
		options.some(({ label }) => MARKED.test(label))
	)
		return undefined;

	const said = paragraphs(texts.slice(rule + 1, first));
	// the question is what is over its answers, when it is one; its title, otherwise
	const last = said.at(-1);
	const title = last?.endsWith('?') ? last : said[0];

	if (!title || PICKER.test(said[0]!)) return undefined;

	return { detail: said.filter((line) => line !== title), options, title };
};

/** Whether two readings of the screen are of the same question. */
export const isSameChoice = (one?: ClaudeChoice, other?: ClaudeChoice) =>
	JSON.stringify(one) === JSON.stringify(other);

/** Whether a hook tells of it as well: its card is better, and may be on its way. */
export const isTold = ({ title }: Pick<ClaudeChoice, 'title'>) =>
	TOLD.test(title);

/** Whether it is asked if the conversation goes on with another model. */
export const isModelChoice = ({ title }: Pick<ClaudeChoice, 'title'>) =>
	/^(?:change|switch) model\b/iu.test(title);
