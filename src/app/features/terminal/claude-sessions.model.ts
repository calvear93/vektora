/*
 * The conversations Claude Code offers to go on with (`/resume`, `claude --resume`). It
 * tells no program of that list, so it is read from the screen, and gone through with the
 * keys a person would press.
 */

import { type ScreenRow } from './claude-survey.model.ts';

/** A conversation of the list. */
export interface ClaudeSessionRow {
	/** What Claude says of it: when it was, its branch, its size, its folder. */
	details: string[];
	isCurrent: boolean;
	name: string;
}

/** The part of the list that is on the screen. */
export interface ClaudeSessions {
	/** How many there are over the ones on show, and under them. */
	above: number;
	below: number;
	/** What Claude says when there is none. */
	empty?: string;
	/** Whether the ones of every project are shown; nothing when the screen does not say. */
	isEverywhere?: boolean;
	/** Whether the keys go to the list, and not to what is searched. */
	isListed: boolean;
	/** Whether only the ones of this branch are shown; nothing when it does not say. */
	isOfBranch?: boolean;
	/** What is searched. */
	query: string;
	rows: ClaudeSessionRow[];
	/** How many there are; nothing while they are searched. */
	total?: number;
}

const TITLE = /^\s*Resume session(?: \(\d+ of (?<total>\d+)\))?$/u;
const SEARCH = /^\s*⌕ ?(?<query>.*)$/u;
/** What it shows with nothing searched. */
const NOTHING = 'type to search';
const MORE = /^\s*(?<way>[↑↓]) (?<count>\d+) more$/u;
const FOOT = /\besc to (?:clear|close|go back)\b/u;
const CURSOR = /^\s*❯ /u;

/**
 * The conversations Claude Code offers, when its list is on the screen.
 *
 * @param rows - the rows on show
 *
 * @returns the list; nothing when it is not there, or is not whole yet
 */
export const sessionsOn = (
	rows: readonly ScreenRow[],
): ClaudeSessions | undefined => {
	const texts = rows.map(({ text }) => text.trimEnd());
	const start = texts.findLastIndex((text) => TITLE.test(text));

	if (start === -1) return undefined;

	const at = texts.findIndex(
		(text, place) => place > start && place <= start + 3 && SEARCH.test(text),
	);

	if (at === -1) return undefined;

	const said = SEARCH.exec(texts[at]!)!.groups!.query!.trim();
	const total = TITLE.exec(texts[start]!)!.groups!.total;
	const more = { '↑': 0, '↓': 0 };
	// what goes together is between two empty rows, or two that say there are more
	const blocks: string[][] = [[]];

	for (const text of texts.slice(at + 1)) {
		const found = MORE.exec(text)?.groups;

		if (found) more[found.way as '↑' | '↓'] = Number(found.count);
		if (found || text === '') blocks.push([]);
		else blocks.at(-1)!.push(text);
	}

	// right under what is searched, it says where it looks
	const [, ...groups] = blocks;
	const whole = groups.filter((group) => group.length > 0);
	const foot = whole.pop()?.map((text) => text.trim()).join(' ') ?? '';

	// with something under it, the list is of before
	if (!FOOT.test(foot)) return undefined;

	const found = whole.filter((group) => group.length > 1);

	return {
		above: more['↑'],
		below: more['↓'],
		empty: found.length === 0 ? whole[0]?.[0]?.trim() : undefined,
		isEverywhere: foot.includes('ctrl+a')
			? foot.includes('ctrl+a to only show')
			: undefined,
		isListed: foot.includes('enter to resume'),
		isOfBranch: foot.includes('ctrl+b')
			? foot.includes('ctrl+b to show all')
			: undefined,
		query: said === NOTHING ? '' : said,
		rows: found.map(([name, ...details]) => ({
			details: details
				.map((text) => text.trim())
				.join(' ')
				.split(' · '),
			isCurrent: CURSOR.test(name!),
			name: name!.replace(CURSOR, '').trim(),
		})),
		total: total === undefined ? undefined : Number(total),
	};
};

/** Whether two readings of the screen say the same. */
export const isSameSessions = (one?: ClaudeSessions, other?: ClaudeSessions) =>
	JSON.stringify(one) === JSON.stringify(other);

/** Whether two rows are the same conversation: how long ago it was goes on changing. */
export const isSameRow = (one: ClaudeSessionRow, other: ClaudeSessionRow) =>
	one.name === other.name &&
	one.details.slice(1).join() === other.details.slice(1).join();

/** An empty search takes no space: in the list it opens a preview. */
export const searchedText = (text: string) =>
	text.replaceAll(/\s+/gu, ' ').trimStart();
