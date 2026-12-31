/** What a key of the settings of Claude takes. */
export type OptionTakes =
	| { kind: 'flag'; usual: boolean }
	| { kind: 'number'; max: number; min: number; usual: number }
	| { kind: 'one'; values: readonly string[] }
	| { kind: 'text' };

export interface ClaudeOption {
	/** Its place in the file (`permissions.defaultMode`). */
	key: string;
	takes: OptionTakes;
}

const flag = (key: string, usual: boolean): ClaudeOption => ({
	key,
	takes: { kind: 'flag', usual },
});
const one = (key: string, ...values: string[]): ClaudeOption => ({
	key,
	takes: { kind: 'one', values },
});
const text = (key: string): ClaudeOption => ({ key, takes: { kind: 'text' } });

/**
 * The settings of Claude that are changed from the app, by what they are about: the ones
 * its schema has, with what it does when nothing is said. The core takes no other.
 */
export const OPTION_GROUPS = {
	answers: [
		text('model'),
		one('effortLevel', 'low', 'medium', 'high', 'xhigh'),
		text('language'),
		one('outputStyle', 'default', 'Proactive', 'Explanatory', 'Learning'),
		flag('alwaysThinkingEnabled', true),
		flag('showThinkingSummaries', false),
	],
	work: [
		one(
			'permissions.defaultMode',
			'default',
			'acceptEdits',
			'plan',
			'auto',
			'dontAsk',
		),
		flag('autoCompactEnabled', true),
		flag('autoMemoryEnabled', true),
		flag('fileCheckpointingEnabled', true),
		flag('respectGitignore', true),
		{
			key: 'cleanupPeriodDays',
			takes: { kind: 'number', max: 3650, min: 1, usual: 30 },
		},
	],
	git: [
		flag('includeGitInstructions', true),
		text('attribution.commit'),
		text('attribution.pr'),
	],
	screen: [
		one(
			'theme',
			'auto',
			'light',
			'dark',
			'light-daltonized',
			'dark-daltonized',
			'light-ansi',
			'dark-ansi',
		),
		one('tui', 'default', 'fullscreen'),
		one('viewMode', 'default', 'verbose', 'focus'),
		one('editorMode', 'normal', 'vim'),
		flag('spinnerTipsEnabled', true),
		flag('showTurnDuration', true),
		flag('prefersReducedMotion', false),
	],
	more: [
		flag('inputNeededNotifEnabled', false),
		flag('agentPushNotifEnabled', false),
		one('autoUpdatesChannel', 'latest', 'stable'),
	],
} as const satisfies Record<string, readonly ClaudeOption[]>;

export type OptionGroup = keyof typeof OPTION_GROUPS;

/** The name of an option among the texts, which have no dots in theirs. */
export const optionName = (key: string) => key.replace('.', '_');

/** What the person changed and did not write yet; `null` takes the key away. */
export type OptionChanges = Readonly<Record<string, unknown>>;

/**
 * What is changed once an option is given a value: nothing, when it is the one the file
 * has already.
 *
 * @param changes - what was changed until now
 * @param values - what the file says
 * @param key - the option
 * @param value - its new value; `null` for none
 *
 * @returns what is changed now
 */
export const withChange = (
	changes: OptionChanges,
	values: Readonly<Record<string, unknown>>,
	key: string,
	value: unknown,
): OptionChanges => {
	const { [key]: _, ...others } = changes;

	return (values[key] ?? null) === value
		? others
		: { ...others, [key]: value };
};

/** A change as the file would say it, before and after. */
export interface OptionLine {
	key: string;
	after?: string;
	before?: string;
}

/**
 * The changes as lines of the file: what each key says, and what it will.
 *
 * @param changes - what was changed
 * @param values - what the file says
 *
 * @returns a line for each, in the order of their names
 */
export const changeLines = (
	changes: OptionChanges,
	values: Readonly<Record<string, unknown>>,
): OptionLine[] => {
	const said = (value: unknown) =>
		value === null || value === undefined
			? undefined
			: JSON.stringify(value);

	return Object.entries(changes)
		.map(([key, value]) => ({
			key,
			after: said(value),
			before: said(values[key]),
		}))
		.toSorted((one, other) => one.key.localeCompare(other.key));
};
