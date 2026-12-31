/** What reads an expression: the one of JavaScript, or ICU, which ObjectScript uses. */
export const REGEX_ENGINES = ['javascript', 'icu'] as const;

export type RegexEngine = (typeof REGEX_ENGINES)[number];

/** The options each engine has, by their letter. */
export const REGEX_FLAGS = {
	icu: ['g', 'i', 'm', 's', 'x'],
	javascript: ['g', 'i', 'm', 's', 'u'],
} as const satisfies Record<RegexEngine, readonly string[]>;

export type RegexFlag = (typeof REGEX_FLAGS)[RegexEngine][number];

/** The views of the lower part of the panel. */
export const REGEX_VIEWS = [
	'matches',
	'replace',
	'split',
	'cases',
	'explain',
] as const;

export type RegexView = (typeof REGEX_VIEWS)[number];

/** A text that has to match, or that has not to. */
export interface RegexCase {
	id: string;
	isMatch: boolean;
	text: string;
}

/** What a panel of expressions has. */
export interface RegexWork {
	cases: readonly RegexCase[];
	engine: RegexEngine;
	/** Letters of `REGEX_FLAGS`. */
	flags: string;
	pattern: string;
	replacement: string;
	text: string;
	view: RegexView;
}

export const NEW_REGEX: RegexWork = {
	cases: [],
	engine: 'javascript',
	flags: 'g',
	pattern: '',
	replacement: '',
	text: '',
	view: 'matches',
};

/** The longest text that is kept with the session, and the most cases. */
const KEPT_TEXT = 100_000;
const KEPT_CASES = 200;

/**
 * What is kept of a panel between runs.
 *
 * @param work - what it has
 *
 * @returns the same, with no more text than is kept
 */
export const keptRegex = (work: RegexWork): RegexWork => ({
	...work,
	cases: work.cases.slice(0, KEPT_CASES),
	text: work.text.slice(0, KEPT_TEXT),
});

const words = (value: unknown) => (typeof value === 'string' ? value : '');

/**
 * The options an engine has, of the ones that are asked for.
 *
 * @param flags - the letters
 * @param engine - the engine
 *
 * @returns the letters it knows, in their order and once each
 */
export const flagsFor = (flags: string, engine: RegexEngine) =>
	REGEX_FLAGS[engine].filter((flag) => flags.includes(flag)).join('');

/**
 * Reads what was kept of a panel, trusting nothing of it.
 *
 * @param value - what was kept
 *
 * @returns what it had; nothing when it is not one
 */
export const readRegex = (value: unknown): RegexWork | undefined => {
	if (typeof value !== 'object' || value === null) return undefined;

	const work = value as Record<string, unknown>;
	const engine =
		REGEX_ENGINES.find((one) => one === work.engine) ?? NEW_REGEX.engine;

	return keptRegex({
		cases: (Array.isArray(work.cases) ? work.cases : []).flatMap(
			(one: Partial<RegexCase> | null) =>
				typeof one?.text === 'string'
					? [
							{
								id: words(one.id) || crypto.randomUUID(),
								isMatch: one.isMatch !== false,
								text: one.text,
							},
						]
					: [],
		),
		engine,
		flags: flagsFor(words(work.flags), engine),
		pattern: words(work.pattern),
		replacement: words(work.replacement),
		text: words(work.text),
		view: REGEX_VIEWS.find((one) => one === work.view) ?? NEW_REGEX.view,
	});
};
