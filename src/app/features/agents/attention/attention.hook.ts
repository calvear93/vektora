import { useAtom, useAtomValue, useSetAtom, useStore } from 'jotai';
import { useEffect, useEffectEvent, useRef } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { shownTabsAtom } from '../../../layout/layout.store.ts';
import { configOf } from '../../../store/config.store.ts';
import { type NoticeTone } from '../../notifications/notifications.model.ts';
import {
	pushNoticeAtom,
	seeNoticesAtom,
} from '../../notifications/notifications.store.ts';
import { windowAsksAtom } from '../../claude/asks/asks.store.ts';
import { quietAtom } from '../../notifications/quiet.store.ts';
import { tabTitle } from '../../workspace/tabs.model.ts';
import { workspaceAtom } from '../../workspace/workspace.store.ts';
import { type AgentStatus, agentStatus } from '../agents.model.ts';
import {
	agentActivityAtom,
	agentDetailAtom,
	forgetAgentAtom,
	endedWorkersAtom,
} from '../agents.store.ts';
import { subagentAlertsOf } from '../workers.model.ts';
import {
	type AgentAlert,
	type AlertKind,
	alertsOf,
	answeredOf,
	isHeard,
	isInSight,
	DEFAULT_ALERTS,
	isUrgent,
	stillWanted,
	withoutAnswered,
} from './attention.model.ts';
import { attentionAtom, raisedAlertsAtom } from './attention.store.ts';
import { playChime } from './chime.ts';

/** How each reason an agent wants the person is drawn among the notifications. */
const NOTICE_TONES: Record<AlertKind, NoticeTone> = {
	done: 'success',
	error: 'danger',
	waiting: 'warning',
};

/**
 * Tells the person of the agents of this window that want them while they look
 * elsewhere: the tab blinks, the window asks for attention in the task bar, the
 * system shows a notice and a sound plays, each as the settings say. Looking at the
 * tab ends it.
 */
export const useAgentAttention = () => {
	const texts = useAppTexts().attention;
	const store = useStore();
	const workspace = useAtomValue(workspaceAtom);
	const activity = useAtomValue(agentActivityAtom);
	const details = useAtomValue(agentDetailAtom);
	const alerts =
		useAtomValue(configOf('agents'))?.agents.alerts ?? DEFAULT_ALERTS;
	const isQuiet = useAtomValue(quietAtom);
	const [marked, setMarked] = useAtom(attentionAtom);
	const [raised, setRaised] = useAtom(raisedAlertsAtom);
	const pushNotice = useSetAtom(pushNoticeAtom);
	const seeNotices = useSetAtom(seeNoticesAtom);
	const forget = useSetAtom(forgetAgentAtom);
	const seen = useRef<Record<string, AgentStatus>>({});
	const { tabs } = workspace;
	// the one among the tabs, and the ones in the bars
	const shown = useAtomValue(shownTabsAtom);

	/** The panes in which all that waits was asked by a subagent. */
	const subagentsAsking = () => {
		const asks = store.get(windowAsksAtom);

		return new Set(
			asks
				.map(({ paneId }) => paneId)
				.filter((paneId) =>
					asks.every((ask) => ask.paneId !== paneId || ask.agent),
				),
		);
	};

	/** Tells the person of what wants them, each way the settings say. */
	const tell = useEffectEvent(
		(news: readonly AgentAlert[], bodies: Record<AlertKind, string>) => {
			if (news.length === 0) return;

			if (alerts.flash && !isQuiet)
				setMarked((before) => ({
					...before,
					...Object.fromEntries(
						news.map(({ tabId, kind }) => [tabId, kind]),
					),
				}));

			if (isHeard(alerts, news, subagentsAsking()) && !isQuiet)
				playChime(news.some(({ kind }) => isUrgent(kind)));

			for (const { paneId, tabId, kind, message } of news) {
				const tab = tabs.find(({ id }) => id === tabId);

				// kept too, for who was away: the notifications of the status bar
				if (tab)
					pushNotice({
						paneId,
						tabId,
						body: message ?? bodies[kind],
						title: texts.title[kind](tabTitle(tab)),
						tone: NOTICE_TONES[kind],
					});

				// the core tells the system, when the window is not the one in front
				if (tab && !isQuiet)
					void ipc()
						.agentAlert({
							paneId,
							body: message ?? bodies[kind],
							title: texts.title[kind](tabTitle(tab)),
							urgent: isUrgent(kind),
						})
						.catch(() => undefined);
			}
		},
	);

	useEffect(() => {
		const now = Object.fromEntries(
			tabs
				.flatMap(({ panes }) => panes)
				.filter((pane) => pane.agent ?? activity[pane.id])
				.map((pane) => [pane.id, agentStatus(pane, activity)]),
		);
		const news = alertsOf(tabs, seen.current, now, details).filter(
			// what the person is looking at needs no telling; behind a pane that fills
			// its tab, it is not looked at
			({ paneId }) =>
				!isInSight(tabs, shown, paneId) || !document.hasFocus(),
		);

		// one that was answered (from a notice, from the panel) asks for nothing more:
		// its tab stops blinking and what it said is not news
		const answered = answeredOf(seen.current, now);

		seen.current = now;

		if (answered.length > 0) {
			setMarked((before) => withoutAnswered(before, tabs, answered, now));
			seeNotices(
				({ paneId, tone }) =>
					tone === NOTICE_TONES.waiting &&
					paneId !== undefined &&
					answered.includes(paneId),
			);
		}

		if (news.length === 0) return;

		tell(news, texts.body);
	}, [
		activity,
		alerts,
		details,
		pushNotice,
		seeNotices,
		setMarked,
		shown,
		tabs,
		texts,
	]);

	// one that was closed, or went to another window, leaves nothing behind
	const known = useRef<ReadonlySet<string>>(new Set<string>());

	useEffect(() => {
		const now = new Set(
			tabs.flatMap(({ panes }) =>
				panes.flatMap(({ agent }) => agent?.id ?? []),
			),
		);

		for (const id of known.current) if (!now.has(id)) forget(id);
		known.current = now;
	}, [forget, tabs]);

	// what a plain terminal said: told when its tab is not the one looked at
	useEffect(() => {
		if (raised.length === 0) return;

		setRaised((all) => all.filter((one) => !raised.includes(one)));

		if (!alerts.terminals) return;

		tell(
			raised.flatMap(({ paneId, ...alert }) => {
				const tab = tabs.find(({ panes }) =>
					panes.some(({ id }) => id === paneId),
				);

				return tab &&
					(!isInSight(tabs, shown, paneId) || !document.hasFocus())
					? [{ ...alert, paneId, tabId: tab.id }]
					: [];
			}),
			texts.terminalBody,
		);
	}, [alerts.terminals, raised, setRaised, shown, tabs, texts]);

	const [ended, setEnded] = useAtom(endedWorkersAtom);

	// a subagent that ended is not its agent being done: it is told on its own, with
	// nothing that calls unless the person asked for that
	useEffect(() => {
		if (ended.length === 0) return;

		// what came since stays for the next time
		setEnded((all) => all.filter((one) => !ended.includes(one)));

		const way = subagentAlertsOf(alerts.subagents);

		if (way === 'off') return;

		const news = ended.flatMap((worker) => {
			const tab = tabs.find(({ panes }) =>
				panes.some(
					({ id, agent }) => (agent?.id ?? id) === worker.agentId,
				),
			);
			const pane = tab?.panes.find(
				({ id, agent }) => (agent?.id ?? id) === worker.agentId,
			);

			return tab &&
				pane &&
				(!isInSight(tabs, shown, pane.id) || !document.hasFocus())
				? [
						{
							body: texts.worker.body(
								worker.purpose || worker.said,
								worker.left,
							),
							paneId: pane.id,
							tabId: tab.id,
							title: texts.worker.title(
								worker.kind || texts.worker.name,
								tabTitle(tab),
							),
							worker: worker.kind || 'general-purpose',
						},
					]
				: [];
		});

		for (const notice of news) pushNotice({ ...notice, tone: 'info' });

		if (way === 'quiet' || isQuiet || news.length === 0) return;
		if (alerts.sound && alerts.subagentSound !== false) playChime(false);

		for (const { body, paneId, title } of news)
			void ipc()
				.agentAlert({ body, paneId, title, urgent: false })
				.catch(() => undefined);
	}, [alerts, ended, isQuiet, pushNotice, setEnded, shown, tabs, texts]);

	// the tab that is looked at stops asking, and so does one that is gone
	useEffect(() => {
		const look = () =>
			setMarked((before) =>
				stillWanted(before, tabs, document.hasFocus() ? shown : []),
			);

		look();
		globalThis.addEventListener('focus', look);

		return () => globalThis.removeEventListener('focus', look);
	}, [marked, setMarked, shown, tabs]);
};
