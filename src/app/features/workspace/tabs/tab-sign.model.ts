import { type AgentStatus } from '../../agents/agents.model.ts';
import { type AlertKind } from '../../agents/attention/attention.model.ts';
import { type AskKind } from '../../claude/asks/ask.model.ts';

/*
 * What the sign over the corner of the icon of a tab says: what the agents in it are
 * at, or how the last thing of a terminal ended.
 */

/** A sign: each has a drawing and a colour of its own. */
export type TabSign =
	'done' | 'ended' | 'error' | 'permission' | 'question' | 'working';

/** From the one that asks most of the person to the one that asks least. */
const ORDER: readonly TabSign[] = [
	'question',
	'permission',
	'error',
	'working',
	'done',
];

/**
 * The sign that stands for the ones of several tabs, of a folded group.
 *
 * @param signs - their signs
 *
 * @returns the one that asks most of the person; nothing when all are over or at rest
 */
export const signOfMany = (signs: ReadonlyArray<TabSign | undefined>) =>
	ORDER.find((sign) => signs.includes(sign));

/** What is known of a tab. */
export interface TabFactsOfSign {
	/** What Claude asks in it, by kind, of what the app can answer. */
	asks: readonly AskKind[];
	/** Whether what its screen asks for is a permission. */
	isLeave?: boolean;
	/** What each of its agents is at, Claude opened by hand too. */
	statuses: readonly AgentStatus[];
	/** Why it wants the person, until it is looked at. */
	wanted?: AlertKind;
}

/**
 * The sign of a tab. What waits for the person goes before what failed, that before what
 * goes on, and that before what is over; an agent at rest that was seen has none. When it
 * is not known what is asked, it is a question.
 *
 * @param facts - what is known of the tab
 *
 * @returns its sign; nothing when there is nothing to say
 */
export const signOf = ({
	asks,
	isLeave,
	statuses,
	wanted,
}: TabFactsOfSign): TabSign | undefined => {
	if (asks.length > 0)
		return asks.includes('question') ? 'question' : 'permission';
	if (statuses.includes('waiting'))
		return isLeave ? 'permission' : 'question';
	if (wanted === 'waiting') return 'question';
	if (wanted === 'error') return 'error';
	if (statuses.includes('working')) return 'working';
	if (wanted === 'done') return 'done';

	return statuses.length > 0 &&
		statuses.every((status) => status === 'ended' || status === 'error')
		? 'ended'
		: undefined;
};
