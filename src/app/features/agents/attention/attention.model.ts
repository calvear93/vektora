import { type AgentAlerts } from '../../../ipc/ipc.model.ts';
import { type Tab } from '../../workspace/tabs.model.ts';
import { type AgentStatus } from '../agents.model.ts';

/*
 * When an agent the person is not looking at wants them: it needs an answer, it
 * finished what it was doing, or it failed.
 */

/** Why an agent wants the person. */
export type AlertKind = 'done' | 'error' | 'waiting';

/** An agent that wants the person, and the tab it is in. */
export interface AgentAlert {
	paneId: string;
	tabId: string;
	kind: AlertKind;
	/** What the agent told the person: what it asks, or the last it said. */
	message?: string;
}

/** The alerts a new install has: the tab and the window blink, and nothing more. */
export const DEFAULT_ALERTS: AgentAlerts = {
	flash: true,
	notify: false,
	sound: false,
	subagents: 'quiet',
	subagentSound: true,
	terminals: true,
};

/**
 * What a change of status is worth telling the person: an agent that starts waiting
 * for them, one that was working and is done, and one that failed.
 *
 * @param before - what the agent was at; nothing for an agent just seen
 * @param now - what it is at
 *
 * @returns why the person is wanted; `null` when they are not
 */
export const alertOf = (
	before: AgentStatus | undefined,
	now: AgentStatus,
): AlertKind | null => {
	if (before === undefined || before === now) return null;
	if (now === 'waiting') return 'waiting';
	if (now === 'error') return 'error';
	if (now === 'idle' && before === 'working') return 'done';

	return null;
};

/**
 * Whether what came plays the sound: not when it is all of subagents, and the person wants
 * none of theirs.
 *
 * @param alerts - what the settings say
 * @param news - what came
 * @param asking - the panes in which it is a subagent that asks
 *
 * @returns whether it sounds
 */
export const isHeard = (
	alerts: Pick<AgentAlerts, 'sound' | 'subagentSound'>,
	news: readonly Pick<AgentAlert, 'kind' | 'paneId'>[],
	asking: ReadonlySet<string>,
) =>
	alerts.sound &&
	news.some(
		({ kind, paneId }) =>
			alerts.subagentSound !== false ||
			kind !== 'waiting' ||
			!asking.has(paneId),
	);

/**
 * Whether an alert asks for the person until they look: an agent that waits or that
 * failed does; one that finished only says so.
 *
 * @param kind - why the person is wanted
 *
 * @returns whether it is urgent
 */
export const isUrgent = (kind: AlertKind) => kind !== 'done';

/**
 * The alerts of the changes between two looks at the agents.
 *
 * @param tabs - the tabs of the window
 * @param before - the status of each agent pane at the last look, by pane id
 * @param now - their status now
 * @param messages - what each agent last told the person, by agent id
 *
 * @returns the alerts, in the order of the tabs
 */
export const alertsOf = (
	tabs: readonly Tab[],
	before: Readonly<Record<string, AgentStatus>>,
	now: Readonly<Record<string, AgentStatus>>,
	messages: Readonly<Record<string, string | undefined>> = {},
): AgentAlert[] =>
	tabs.flatMap((tab) =>
		tab.panes.flatMap((pane) => {
			const status = now[pane.id];
			const kind = status && alertOf(before[pane.id], status);

			return kind
				? [
						{
							paneId: pane.id,
							tabId: tab.id,
							kind,
							message:
								kind === 'error'
									? undefined
									: messages[pane.agent?.id ?? pane.id],
						},
					]
				: [];
		}),
	);

/**
 * The agents that waited for the person at the last look and do not any more: they
 * were answered, from wherever it was (a notice, the panel, their own tab).
 *
 * @param before - the status of each agent pane at the last look, by pane id
 * @param now - their status now
 *
 * @returns the ids of their panes
 */
export const answeredOf = (
	before: Readonly<Record<string, AgentStatus>>,
	now: Readonly<Record<string, AgentStatus>>,
) =>
	Object.keys(before).filter(
		(paneId) => before[paneId] === 'waiting' && now[paneId] !== 'waiting',
	);

/**
 * The marks without the ones of the tabs that only waited for an answer they now have.
 *
 * @param marked - why each tab wants the person, by tab id
 * @param tabs - the tabs of the window
 * @param answered - the panes that do not wait any more
 * @param now - the status of each agent pane now
 *
 * @returns the marks that stay; the same object when nothing changed
 */
export const withoutAnswered = (
	marked: Readonly<Record<string, AlertKind>>,
	tabs: readonly Tab[],
	answered: readonly string[],
	now: Readonly<Record<string, AgentStatus>>,
) => {
	const done = tabs
		.filter(
			({ id, panes }) =>
				marked[id] === 'waiting' &&
				panes.some((pane) => answered.includes(pane.id)) &&
				// another agent of the tab may still wait
				panes.every((pane) => now[pane.id] !== 'waiting'),
		)
		.map(({ id }) => id);

	return done.length === 0
		? marked
		: Object.fromEntries(
				Object.entries(marked).filter(([id]) => !done.includes(id)),
			);
};

/**
 * Whether a pane is before the eyes of the person: its tab is shown, and no other pane
 * of it fills the tab.
 *
 * @param tabs - the tabs
 * @param shown - the tabs that are shown
 * @param paneId - the pane
 *
 * @returns whether it is in sight
 */
export const isInSight = (
	tabs: readonly Tab[],
	shown: readonly string[],
	paneId: string,
) => {
	const tab = tabs.find(({ panes }) => panes.some(({ id }) => id === paneId));

	return (
		tab !== undefined &&
		shown.includes(tab.id) &&
		(tab.zoomedPaneId === undefined || tab.zoomedPaneId === paneId)
	);
};

/**
 * The tabs that still want the person: the ones marked, without the one being looked
 * at and without the ones that are gone.
 *
 * @param marked - why each tab wants the person, by tab id
 * @param tabs - the tabs of the window
 * @param seen - the tabs the person is looking at
 *
 * @returns the marks that stay; the same object when nothing changed
 */
export const stillWanted = (
	marked: Readonly<Record<string, AlertKind>>,
	tabs: readonly Tab[],
	seen: readonly string[],
) => {
	const kept = Object.fromEntries(
		Object.entries(marked).filter(
			([tabId]) =>
				!seen.includes(tabId) && tabs.some(({ id }) => id === tabId),
		),
	);

	return Object.keys(kept).length === Object.keys(marked).length
		? marked
		: kept;
};
