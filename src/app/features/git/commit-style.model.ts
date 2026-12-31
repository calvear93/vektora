import { type AgentActivity } from '../../ipc/ipc.model.ts';
import { agentStatus } from '../agents/agents.model.ts';
import { tidyPath } from '../files/files.model.ts';
import { type Pane } from '../workspace/tabs.model.ts';

/** How commit messages are written: with the emoji of each type, or without. */
export type CommitStyle = 'gitmoji' | 'plain';

/** The types of Conventional Commits, each with its gitmoji. */
export const COMMIT_TYPES = [
	{ emoji: '✨', type: 'feat' },
	{ emoji: '🐛', type: 'fix' },
	{ emoji: '♻️', type: 'refactor' },
	{ emoji: '📝', type: 'docs' },
	{ emoji: '✅', type: 'test' },
	{ emoji: '🔧', type: 'chore' },
	{ emoji: '⚡', type: 'perf' },
	{ emoji: '💄', type: 'style' },
	{ emoji: '📦', type: 'build' },
	{ emoji: '👷', type: 'ci' },
	{ emoji: '⏪', type: 'revert' },
] as const;

export type CommitType = (typeof COMMIT_TYPES)[number]['type'];

/** The longest subject a message should have. */
export const SUBJECT_MAX = 72;

/** How long an agent that was asked for a message is waited for. */
export const ASK_TIMEOUT = 120_000;

/** What the first line of a message says, when it follows the standard. */
export interface Subject {
	emoji: string;
	isBreaking: boolean;
	scope: string;
	summary: string;
	type: string;
}

const SUBJECT =
	/^(?<type>[a-z]+)(?:\((?<scope>[^\n()]*)\))?(?<bang>!)?(?: +(?<emoji>[^\s:]+))?:(?: (?<summary>.*))?$/u;

/**
 * The emoji of a type.
 *
 * @param type - the type (`feat`)
 *
 * @returns its emoji; nothing for a type that is not of the standard
 */
export const emojiOf = (type: string) =>
	COMMIT_TYPES.find((known) => known.type === type)?.emoji;

/**
 * Reads the first line of a message.
 *
 * @param message - the message
 *
 * @returns its parts; nothing when it does not follow the standard
 */
export const parseSubject = (message: string): Subject | null => {
	const groups = SUBJECT.exec(message.split('\n', 1)[0]!.trimEnd())?.groups;

	if (!groups) return null;

	return {
		emoji: groups.emoji ?? '',
		isBreaking: Boolean(groups.bang),
		scope: groups.scope ?? '',
		summary: groups.summary ?? '',
		type: groups.type!,
	};
};

/**
 * Gives a message the prefix of a type and a scope: the one it had is replaced, and
 * what it says is kept.
 *
 * @param message - the message
 * @param type - the type
 * @param scope - the scope; none when empty
 * @param style - how messages are written
 *
 * @returns the message, with the prefix
 */
export const withPrefix = (
	message: string,
	type: string,
	scope: string,
	style: CommitStyle,
) => {
	const [first = '', ...rest] = message.split('\n');
	const parsed = parseSubject(first);
	const area = scope.trim().replaceAll(/[\s()]+/gu, '-');
	const emoji = style === 'gitmoji' ? emojiOf(type) : undefined;
	const prefix = [
		type,
		area && `(${area})`,
		parsed?.isBreaking && '!',
		emoji && ` ${emoji}`,
	]
		.filter(Boolean)
		.join('');

	return [
		`${prefix}: ${parsed ? parsed.summary : first.trim()}`,
		...rest,
	].join('\n');
};

/** What a message lacks to follow the standard. */
export type StyleProblem = 'emoji' | 'format' | 'long' | 'summary' | 'type';

/**
 * What a message lacks to follow the standard.
 *
 * @param message - the message
 * @param style - how messages are written
 *
 * @returns what it lacks; nothing when it follows it, or when it is empty
 */
export const styleProblem = (
	message: string,
	style: CommitStyle,
): StyleProblem | undefined => {
	if (!message.trim()) return undefined;

	const parsed = parseSubject(message);

	if (!parsed) return 'format';

	const emoji = emojiOf(parsed.type);

	if (!emoji) return 'type';
	if (!parsed.summary.trim()) return 'summary';
	if (style === 'gitmoji' ? parsed.emoji !== emoji : parsed.emoji !== '')
		return 'emoji';

	return [...message.split('\n', 1)[0]!].length > SUBJECT_MAX
		? 'long'
		: undefined;
};

const TYPES_WITH_EMOJI = COMMIT_TYPES.map(
	({ emoji, type }) => `${type} ${emoji}`,
).join(', ');

const RULES: Readonly<Record<CommitStyle, string>> = {
	gitmoji: `Conventional Commits with gitmoji: the subject is type(optional scope) emoji: summary, with the emoji of its type (${TYPES_WITH_EMOJI}), for example feat(auth) ✨: add the login form`,
	plain: `Conventional Commits: the subject is type(optional scope): summary, with a type among ${COMMIT_TYPES.map(({ type }) => type).join(', ')}, for example feat(auth): add the login form`,
};

/** The marks an agent writes its message between: the core takes it from there. */
export const MESSAGE_MARKS = ['<commit-message>', '</commit-message>'] as const;

/**
 * What an agent that is open is asked, to have it write a commit message: one line,
 * as it is typed in its terminal. It only has to answer, so it can whatever the mode
 * it asks for permissions in.
 *
 * @param style - how messages are written
 * @param repo - the folder of the repository
 *
 * @returns the request
 */
export const commitRequest = (style: CommitStyle, repo: string) =>
	[
		`Write the commit message for what is staged in ${repo.replaceAll(/\s+/gu, ' ')} (look at git diff --staged for what you do not know of it).`,
		`${RULES[style]}; in English, imperative, at most ${SUBJECT_MAX} characters, no final period; add a short body after a blank line only when the subject cannot say why.`,
		'Do not commit, do not change any file and do not make a plan.',
		`Just answer with the message alone between the marks ${MESSAGE_MARKS[0]} and ${MESSAGE_MARKS[1]}.`,
	].join(' ');

/** An agent that is open, as the one to ask for a message. */
export interface CommitAgent {
	agentId: string;
	paneId: string;
	/** Whether it can be asked now: it waits for the person to write. */
	isFree: boolean;
	/** Whether it works in the repository. */
	isHere: boolean;
	title: string;
}

const isUnder = (root: string, path: string | undefined) => {
	if (!path) return false;

	const [base, tidy] = [
		tidyPath(root).replace(/\/$/u, '').toLowerCase(),
		tidyPath(path).replace(/\/$/u, '').toLowerCase(),
	];

	return tidy === base || tidy.startsWith(`${base}/`);
};

/**
 * The agents that are open, as the ones a message can be asked of. One that works,
 * or that asks something, is not free: what is typed to it would answer its question.
 *
 * @param panes - the panes that run an agent
 * @param activity - what each agent last reported, by id
 * @param repo - the folder of the repository
 *
 * @returns the agents, in the order of their tabs
 */
export const commitAgents = (
	panes: readonly Pane[],
	activity: Readonly<Record<string, AgentActivity>>,
	repo: string,
): CommitAgent[] =>
	panes
		.filter((pane) => pane.agent && pane.exitCode === undefined)
		.map((pane) => ({
			agentId: pane.agent!.id,
			paneId: pane.id,
			isFree: agentStatus(pane, activity) === 'idle',
			isHere: isUnder(repo, pane.cwd ?? pane.launch.cwd),
			title: pane.title,
		}));

/**
 * The agent a message is asked of when the person names none: one that is free and
 * works in the repository; among several, the one that was last used.
 *
 * @param agents - the agents that are open
 * @param lastUsed - the panes of agents, from the last one looked at
 *
 * @returns the agent; nothing when none can be asked
 */
export const pickCommitAgent = (
	agents: readonly CommitAgent[],
	lastUsed: readonly string[],
) => {
	const able = agents.filter(({ isFree, isHere }) => isFree && isHere);
	const recent = lastUsed.find((paneId) =>
		able.some((agent) => agent.paneId === paneId),
	);

	return able.find(({ paneId }) => paneId === recent) ?? able[0];
};

/**
 * The message an agent handed over, as it is put in the box: with the prefix of the
 * standard when it has a known type and lacks its emoji.
 *
 * @param text - what the agent wrote
 * @param style - how messages are written
 *
 * @returns the message
 */
export const handedMessage = (text: string, style: CommitStyle) => {
	const parsed = parseSubject(text);

	return parsed &&
		emojiOf(parsed.type) &&
		styleProblem(text, style) === 'emoji'
		? withPrefix(text, parsed.type, parsed.scope, style)
		: text.trim();
};
