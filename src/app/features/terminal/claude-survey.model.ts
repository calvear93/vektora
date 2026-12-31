/*
 * What Claude asks of itself now and then, over the box a person writes in: how it is
 * doing, and whether Anthropic may read the session. It tells no program that it asks, so
 * it is read from the screen, with the keys it says that answer it. What is not exactly
 * that is left alone: the question is still there, in the terminal.
 */

/** A way to answer, and the key it says that does it: its place, in a menu. */
export interface SurveyOption {
	key: string;
	label: string;
}

export interface ClaudeSurvey {
	/** `rating` for how it is doing, `share` for giving the session away. */
	kind: 'rating' | 'share';
	options: SurveyOption[];
	question: string;
	/** Whether nothing is written in the box: a key would go into it otherwise. */
	isFree: boolean;
	/** In a menu gone along with the arrows, the key of the one that Enter would choose. */
	cursor?: string;
}

/** How an answer about how Claude is doing reads at a glance. */
export type SurveyTone = 'danger' | 'success' | 'warning';

const TONES: Record<string, SurveyTone> = {
	bad: 'danger',
	fine: 'warning',
	good: 'success',
};

/**
 * The colour of an answer: only of those that say how it is doing. Giving the session
 * away has none, so that nothing invites to it.
 *
 * @param survey - what is asked
 * @param option - the answer
 *
 * @returns its tone; none when it has no colour
 */
export const surveyTone = (
	{ kind }: Pick<ClaudeSurvey, 'kind'>,
	{ label }: SurveyOption,
): SurveyTone | undefined =>
	kind === 'rating' ? TONES[label.trim().toLowerCase()] : undefined;

/** A row of the screen: all it says, and what it says without what is dimmed. */
export interface ScreenRow {
	firm: string;
	text: string;
}

const QUESTIONS = [
	[/How (?:is|well is) Claude (?:doing|following)\b/u, 'rating'],
	[/Can Anthropic look at your session transcript/u, 'share'],
] as const;

/** `1: Bad`, among others in its row or alone in it. */
const OPTION = /^(?<key>\d):\s(?<label>.+)$/u;

const PROMPT = '❯';

const isRule = (row = '') => /^─{3}/u.test(row);

/** How many rows over the box a question may take. */
const REACH = 10;

const optionsIn = (row: string): SurveyOption[] => {
	if (!/^\s*\d:\s/u.test(row)) return [];

	return row
		.split(/\s(?=\d:\s)/u)
		.map((part) => OPTION.exec(part.trim())?.groups)
		.filter((groups) => groups !== undefined)
		.map(({ key, label }) => ({ key: key!, label: label!.trim() }));
};

/** What it says under a menu, which is in the place of its box. */
const CONFIRMS = /^enter to confirm\s.*\besc to close$/iu;

/** `❯ No`, and `  Yes` for the ones that are not under the cursor. */
const CHOICE = /^\s*(?:(?<cursor>❯)\s+)?(?<label>[^\s❯].*)$/u;

/** What it asks with a menu: the question under its line, and nothing after its foot. */
const menuOn = (rows: readonly string[]): ClaudeSurvey | undefined => {
	const foot = rows.findLastIndex((row) => row.trim() !== '');
	const rule = rows.findLastIndex(isRule);

	if (rule === -1 || foot < rule || !CONFIRMS.test(rows[foot]!.trim()))
		return undefined;

	const said = rows.slice(rule + 1, foot).map((row) => row.trimEnd());

	while (said.at(-1) === '') said.pop();

	const list = said.splice(said.lastIndexOf('') + 1);
	const found = list.map((row) => CHOICE.exec(row)?.groups);
	const cursor = found.findIndex((groups) => groups?.cursor);
	const start = said.findIndex((row) => row !== '');
	const end = said.indexOf('', start);
	const question = said
		.slice(Math.max(start, 0), end === -1 ? undefined : end)
		.map((row) => row.trim())
		.join(' ');
	const [, kind] = QUESTIONS.find(([asks]) => asks.test(question)) ?? [];

	if (
		!kind ||
		found.length < 2 ||
		found.filter((groups) => groups?.cursor).length !== 1
	)
		return undefined;

	return {
		cursor: String(cursor + 1),
		isFree: true,
		kind,
		options: found.map((groups, at) => ({
			key: String(at + 1),
			label: groups!.label!.trim(),
		})),
		question,
	};
};

/**
 * What Claude asks of itself on the screen, when it does.
 *
 * @param rows - the rows on show
 *
 * @returns the question and how it is answered; nothing when it asks nothing, or in a way
 * that is not known
 */
export const surveyOn = (
	rows: readonly ScreenRow[],
): ClaudeSurvey | undefined => {
	const box = rows.findLastIndex(
		({ text }, at) => text.startsWith(PROMPT) && isRule(rows[at - 1]?.text),
	);

	if (box < 2) return menuOn(rows.map(({ text }) => text));

	const over = rows.slice(Math.max(box - 1 - REACH, 0), box - 1);
	const at = over.findLastIndex(({ text }) =>
		QUESTIONS.some(([said]) => said.test(text)),
	);

	if (at === -1) return undefined;

	const after = over.slice(at + 1).map(({ text }) => text);
	const first = after.findIndex((row) => optionsIn(row).length > 0);

	if (first === -1) return undefined;

	const options = after.slice(first).flatMap(optionsIn);
	const isLast = after
		.slice(first)
		.every((row) => row.trim() === '' || optionsIn(row).length > 0);
	const keys = new Set(options.map(({ key }) => key));

	// something else after them is an answer of Claude that speaks of it
	if (!isLast || options.length < 2 || keys.size !== options.length)
		return undefined;

	// the question may go on in the next row, when there is no room for it
	const question = [over[at]!.text, ...after.slice(0, first)]
		.map((row) => row.trim())
		.filter((row) => row && !/^learn more/iu.test(row))
		.join(' ')
		.replace(/^\P{L}+/u, '');
	const [, kind] = QUESTIONS.find(([said]) => said.test(question)) ?? [];

	if (!kind) return undefined;

	const end = rows.findIndex(({ text }, row) => row > box && isRule(text));
	const written = rows
		.slice(box, end === -1 ? box + 1 : end)
		.map(({ firm }) => firm)
		.join('')
		.replace(PROMPT, '')
		.trim();

	return { isFree: written === '', kind, options, question };
};

/** Whether two readings of the screen are of the same question. */
export const isSameSurvey = (one?: ClaudeSurvey, other?: ClaudeSurvey) =>
	JSON.stringify(one) === JSON.stringify(other);
