import {
	type ClaudeRule,
	type HarnessAccess,
	type RuleKind,
} from '../../ipc/ipc.model.ts';

/** The kinds of rules, the one that wins first. */
export const RULE_KINDS = ['deny', 'ask', 'allow'] as const;

/** The modes an agent can enter in from here: never one that asks nothing. */
export const ACCESS_MODES = [
	'manual',
	'plan',
	'acceptEdits',
	'auto',
	'dontAsk',
] as const;

/** A mode an agent enters in. */
export type EntryMode = (typeof ACCESS_MODES)[number];

/**
 * The mode a harness enters in, as it is chosen here.
 *
 * @param mode - what the settings hold: `default` is what the one that asks was called
 *
 * @returns the mode; nothing when it is left to Claude, or is none of these
 */
export const entryMode = (mode: string | undefined): EntryMode | undefined => {
	const named = mode === 'default' ? 'manual' : mode;

	return ACCESS_MODES.find((known) => known === named);
};

/** What a harness that adds nothing holds. */
export const NO_ACCESS: HarnessAccess = {
	allow: [],
	ask: [],
	deny: [],
	folders: [],
	mode: '',
	servers: [],
	tools: [],
};

/** A rule as it is shown: where it comes from, and whether it does anything. */
export interface ShownRule {
	kind: RuleKind;
	rule: string;
	/** Its file; empty for one of Vektora. */
	file: string;
	/** Whether it lets through much more than one thing. */
	isBroad: boolean;
	/** The kind of the rule that leaves this one with no effect. */
	beatenBy: RuleKind | null;
	scope: ClaudeRule['scope'] | 'vektora';
}

/** The tools that can change or send anything: a whole one is worth a warning. */
const STRONG = new Set(['Bash', 'Edit', 'PowerShell', 'WebFetch', 'Write']);

const parts = (rule: string) => {
	const at = rule.indexOf('(');

	return at === -1
		? { tool: rule, what: '' }
		: { tool: rule.slice(0, at), what: rule.slice(at + 1, -1) };
};

/** Whether what a rule says of its tool is all of it. */
const isWhole = (what: string) =>
	['', '*', '**', ':*', 'domain:*'].includes(what.trim());

/**
 * Whether a text can be a rule: a tool, or a tool with what of it.
 *
 * @param rule - the text
 *
 * @returns whether it is one
 */
export const isRule = (rule: string) =>
	/^[A-Za-z][\w*-]*(?:\([^\n]+\))?$/u.test(rule);

/**
 * Whether a rule that allows lets a whole tool through, one that can change or send
 * anything, or every tool of a server that is not named.
 *
 * @param rule - the rule
 *
 * @returns whether it is broad
 */
export const isBroad = (rule: string) => {
	const { tool, what } = parts(rule);

	if (/^mcp__\*?$|^\*$/u.test(tool)) return true;

	return STRONG.has(tool) && isWhole(what);
};

/** Whether what one rule names is all in another one. */
const covers = (wide: string, narrow: string) => {
	if (wide === narrow) return true;

	const [one, other] = [parts(wide), parts(narrow)];
	const isTool =
		one.tool === other.tool ||
		(one.tool.startsWith('mcp__') &&
			(one.tool.endsWith('*')
				? other.tool.startsWith(one.tool.slice(0, -1))
				: other.tool.startsWith(`${one.tool}__`)));

	return isTool && isWhole(one.what);
};

/**
 * Every rule there is, the ones that win first: what forbids goes before what asks, and
 * that before what allows, wherever each one is written.
 *
 * @param rules - the ones of the settings of Claude
 * @param access - the ones Vektora adds
 *
 * @returns the rules, each with whether another one leaves it with no effect
 */
export const shownRules = (
	rules: readonly ClaudeRule[],
	access: HarnessAccess = NO_ACCESS,
): ShownRule[] => {
	const all = RULE_KINDS.flatMap((kind) => [
		...access[kind].map((rule) => ({
			file: '',
			kind,
			rule,
			scope: 'vektora' as const,
		})),
		...rules.filter((held) => held.kind === kind),
	]);

	return all.map((held) => ({
		...held,
		isBroad: held.kind === 'allow' && isBroad(held.rule),
		beatenBy:
			RULE_KINDS.slice(0, RULE_KINDS.indexOf(held.kind)).find((kind) =>
				all.some(
					(other) =>
						other.kind === kind && covers(other.rule, held.rule),
				),
			) ?? null,
	}));
};

/**
 * Whether a harness adds something that a project can keep in its settings.
 *
 * @param access - what it adds
 *
 * @returns whether there is any
 */
export const hasRules = ({ allow, ask, deny, folders, mode }: HarnessAccess) =>
	allow.length + ask.length + deny.length + folders.length > 0 || mode !== '';

/**
 * Whether a harness adds anything: rules, servers or tools. One that does not is not
 * kept.
 *
 * @param access - what the harness adds
 *
 * @returns whether it does
 */
export const addsSomething = (access: HarnessAccess) =>
	hasRules(access) ||
	access.servers.length > 0 ||
	(access.tools ?? []).length > 0;

/** How a file is indented: with tabs, or with as many spaces as its first line. */
const indentOf = (text: string) =>
	/^(?<blank>[\t ]+)\S/mu.exec(text)?.groups?.blank ?? '  ';

/**
 * Adds the rules of a harness to the settings of its project. What the file has stays,
 * in its order, and nothing is added twice.
 *
 * @param text - the file, empty when there is none
 * @param access - what the harness adds
 *
 * @returns the file with them, or `null` when it is not settings that can be read
 */
export const withRules = (text: string, access: HarnessAccess) => {
	let held: unknown;

	try {
		held = JSON.parse(text.trim() === '' ? '{}' : text);
	} catch {
		return null;
	}

	if (typeof held !== 'object' || held === null || Array.isArray(held))
		return null;

	const settings = held as Record<string, unknown>;
	const permissions = {
		...(settings.permissions as Record<string, unknown> | undefined),
	};

	for (const [name, list] of [
		['allow', access.allow],
		['ask', access.ask],
		['deny', access.deny],
		['additionalDirectories', access.folders],
	] as const) {
		const known = Array.isArray(permissions[name])
			? (permissions[name] as unknown[])
			: [];

		if (list.length > 0)
			permissions[name] = [
				...known,
				...list.filter((rule) => !known.includes(rule)),
			];
	}
	// in a file of settings the one that asks goes by the name it always had
	if (access.mode)
		permissions.defaultMode =
			access.mode === 'manual' ? 'default' : access.mode;

	const written = JSON.stringify(
		{ ...settings, permissions },
		null,
		indentOf(text),
	);
	const isCrlf = text.includes('\r\n');

	return `${isCrlf ? written.replaceAll('\n', '\r\n') : written}${isCrlf ? '\r\n' : '\n'}`;
};
