import { type IconName } from '#libs/ui-core';
import { type ReactNode } from 'react';
import { type AppTexts } from '../../../i18n/en.ts';
import { type AgentActivity, type Harness } from '../../../ipc/ipc.model.ts';
import { harnessOfPane } from '../../agents/agent-look.hook.ts';
import { agentStatus, type AgentStatus } from '../../agents/agents.model.ts';
import { type AlertKind } from '../../agents/attention/attention.model.ts';
import { nativePath, tidyPath } from '../../files/files.model.ts';
import {
	isDraft,
	type Pane,
	type PaneKind,
	type Tab,
	tabTitle,
	type Workspace,
} from '../../workspace/tabs.model.ts';
import {
	type ItemKind,
	type ItemState,
	type SearchItem,
} from '../omnisearch.model.ts';
import { fileLook } from './files.source.ts';

/** What the open things are read from. */
export interface OpenSources {
	/** What each agent last said it is doing, by agent. */
	activity: Readonly<Record<string, AgentActivity>>;
	/** Why each tab wants the person, by tab. */
	attention: Readonly<Record<string, AlertKind>>;
	/** Whether agents can be started. */
	canStart: boolean;
	harnesses: readonly Harness[];
	texts: AppTexts;
	workspace: Workspace;
	draw?: (pane: Pane) => ReactNode;
}

/** What is done with an open thing. */
export interface OpenHandlers {
	goToPane: (paneId: string) => void;
	startAgent: (harness: Harness) => void;
}

const KINDS = {
	agent: 'agent',
	diff: 'document',
	document: 'document',
	flow: 'flow',
	history: 'commit',
	http: 'document',
	merge: 'document',
	proposal: 'document',
	query: 'document',
	regex: 'document',
	browser: 'document',
	terminal: 'terminal',
} as const satisfies Record<PaneKind, ItemKind>;

const ICONS = {
	agent: 'bot',
	diff: 'columns',
	document: 'file',
	flow: 'workflow',
	history: 'git-commit',
	http: 'send',
	merge: 'git-merge',
	proposal: 'columns',
	query: 'database',
	regex: 'regex',
	browser: 'globe',
	terminal: 'terminal',
} as const satisfies Record<PaneKind, IconName>;

/** How each thing an agent can be at is told: working goes on, waiting is for the person. */
const AGENT_TONES = {
	ended: 'neutral',
	error: 'danger',
	idle: 'success',
	running: 'info',
	starting: 'info',
	waiting: 'warning',
	working: 'info',
} as const satisfies Record<AgentStatus, ItemState['tone']>;

const ALERT_TONES = {
	done: 'success',
	error: 'danger',
	waiting: 'warning',
} as const satisfies Record<AlertKind, ItemState['tone']>;

/** How an open thing is: what it wants first, then what it is at, then where it is. */
const stateOf = (
	pane: Pane,
	tab: Tab,
	isCurrent: boolean,
	{ activity, attention, texts }: OpenSources,
): ItemState | undefined => {
	const { states } = texts.search;

	if (pane.kind === 'agent') {
		const status = agentStatus(pane, activity);

		return {
			isLive: status === 'working',
			label: texts.agents.status[status],
			tone: AGENT_TONES[status],
		};
	}

	const wanted = attention[tab.id];

	if (wanted && pane.id === tab.activePaneId)
		return {
			label: texts.attention.short[wanted],
			tone: ALERT_TONES[wanted],
		};
	if (pane.isDirty) return { label: states.unsaved, tone: 'warning' };
	if (pane.exitCode) return { label: states.failed, tone: 'danger' };
	if (pane.exitCode !== undefined)
		return { label: states.ended, tone: 'neutral' };

	return isCurrent ? { label: states.current, tone: 'neutral' } : undefined;
};

/** Where something is: the folder of a terminal, the file of a document. */
const placeOf = (pane: Pane) => {
	const path = pane.document?.path ?? pane.cwd ?? pane.launch.cwd;

	return path && !isDraft(path) ? nativePath(tidyPath(path)) : undefined;
};

/**
 * What is open in the window: each terminal, agent, file and flow, even the ones that
 * share a tab, with how it is.
 *
 * @param sources - the tabs and what their agents are at
 * @param handlers - what is done with them
 *
 * @returns the open things, in the order of the tabs
 */
export const openItems = (
	sources: OpenSources,
	handlers: OpenHandlers,
): SearchItem[] => {
	const { canStart, draw, harnesses, texts, workspace } = sources;
	const { search } = texts;

	return workspace.tabs.flatMap((tab) =>
		tab.panes.map((pane): SearchItem => {
			const isCurrent =
				tab.id === workspace.activeTabId &&
				pane.id === tab.activePaneId;
			const harness = harnessOfPane(harnesses, pane.agent && pane);
			const title = tabTitle(tab);

			return {
				id: `open:${pane.id}`,
				action: search.actions.goTo,
				alsoIn: pane.kind === 'agent' ? 'agents' : undefined,
				// a tab with one pane is told by its own name
				detail: placeOf(pane),
				icon: ICONS[pane.kind],
				// a file looks as it does among the files
				...(pane.document && fileLook(pane.document.path)),
				isCurrent,
				keywords: [title, pane.title, tab.name ?? ''],
				kind: KINDS[pane.kind],
				label: tab.panes.length === 1 ? title : pane.title,
				name: harness?.name,
				scope: 'open',
				state: stateOf(pane, tab, isCurrent, sources),
				leading:
					pane.kind === 'agent' || pane.kind === 'terminal'
						? draw?.(pane)
						: undefined,
				run: () => handlers.goToPane(pane.id),
				...(harness &&
					canStart && {
						alternative: {
							label: search.actions.startAnother,
							run: () => handlers.startAgent(harness),
						},
					}),
			};
		}),
	);
};
