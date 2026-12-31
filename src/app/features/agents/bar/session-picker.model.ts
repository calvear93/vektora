/*
 * The two lists of Claude Code that change what a session runs with: `/model` and
 * `/effort`. Written with their value (`/model opus`) they change what every new session
 * starts with too; only from the list can it be asked for one session alone.
 */

import { type ScreenRow } from '../../terminal/claude-survey.model.ts';

/** One of the things that can be chosen, and whether the cursor is on it. */
export interface PickerOption {
	isCurrent: boolean;
	name: string;
}

export interface SessionPicker {
	kind: 'effort' | 'model';
	/** What chooses for this session alone; nothing in a Claude that has no such thing. */
	onlyHere: 'enter' | 's' | undefined;
	options: PickerOption[];
}

const RULE = /^\s*[─▔]{10,}\s*$/u;
const MODEL_TITLE = /^\s*select model\s*$/iu;
const EFFORT_TITLE = /^\s*effort\s*$/iu;
const MODEL_ROW = /^ *(?<cursor>❯ *)?\d+\. +(?<name>\S+(?: \S+)*)/u;
/** With room beside it, another choice is drawn on the same rows. */
const EFFORT_POINT = /^\s*─*▲─*(?:\s|$)/u;
const LEAVES = /\besc to cancel\b/iu;
const ONLY_HERE = /\b(?<key>enter|s) to use this session only\b/iu;

/** The levels under the line, and the one its mark is over. */
const levelsOf = (rows: readonly string[]): PickerOption[] => {
	const at = rows.findIndex((row) => EFFORT_POINT.test(row));

	if (at === -1) return [];

	const point = rows[at]!.indexOf('▲');
	const end = rows[at]!.lastIndexOf('─');
	const under = (rows[at + 1] ?? '').slice(0, end + 2);
	const words = [...under.matchAll(/\p{L}+/gu)].map(
		({ 0: name, index }) => ({
			away: Math.abs(index + (name.length - 1) / 2 - point),
			name: name.toLowerCase(),
		}),
	);
	const nearest = Math.min(...words.map(({ away }) => away));

	return words.map(({ away, name }) => ({
		isCurrent: away === nearest,
		name,
	}));
};

const modelsOf = (rows: readonly string[]): PickerOption[] =>
	rows.flatMap((row) => {
		const found = MODEL_ROW.exec(row)?.groups;

		return found
			? [
					{
						isCurrent: found.cursor !== undefined,
						name: found.name!.toLowerCase(),
					},
				]
			: [];
	});

/**
 * The list that is open over the box of Claude, when one of the two is.
 *
 * @param rows - the rows on show
 *
 * @returns what can be chosen in it; nothing when none is open
 */
export const pickerOn = (
	rows: readonly ScreenRow[],
): SessionPicker | undefined => {
	const texts = rows.map(({ text }) => text.replaceAll('\u00A0', ' '));
	const title = texts.findLastIndex(
		(text) => MODEL_TITLE.test(text) || EFFORT_TITLE.test(text),
	);

	// under the line it draws over what takes the place of its box
	if (title < 1 || !texts.slice(0, title).some((text) => RULE.test(text)))
		return undefined;

	const under = texts.slice(title + 1);
	const said = under.map((text) => text.trim()).join(' ');

	if (!LEAVES.test(said)) return undefined;

	const kind = MODEL_TITLE.test(texts[title]!) ? 'model' : 'effort';
	const options = kind === 'model' ? modelsOf(under) : levelsOf(under);

	return options.filter(({ isCurrent }) => isCurrent).length === 1
		? {
				kind,
				onlyHere: ONLY_HERE.exec(said)?.groups?.key?.toLowerCase() as
					'enter' | 's' | undefined,
				options,
			}
		: undefined;
};

/**
 * Where a value is in the list.
 *
 * @param picker - the list
 * @param value - the model or the effort, as the app names it
 *
 * @returns its place; -1 when it is not there
 */
export const placeIn = ({ kind, options }: SessionPicker, value: string) =>
	options.findIndex(({ name }) =>
		kind === 'effort'
			? name === value.toLowerCase()
			: name.split(' ')[0] === value.toLowerCase(),
	);
