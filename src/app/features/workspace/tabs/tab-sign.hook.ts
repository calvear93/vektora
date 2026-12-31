import { atom, type Getter, useAtomValue } from 'jotai';
import { useMemo } from 'react';
import { agentStatus } from '../../agents/agents.model.ts';
import {
	agentActivityAtom,
	claudePanesAtom,
	leavePanesAtom,
} from '../../agents/agents.store.ts';
import { attentionAtom } from '../../agents/attention/attention.store.ts';
import { askKind } from '../../claude/asks/ask.model.ts';
import { asksAtom } from '../../claude/asks/asks.store.ts';
import { type Tab } from '../tabs.model.ts';
import { workspaceAtom } from '../workspace.store.ts';
import { signOf, signOfMany } from './tab-sign.model.ts';

/** Of all the panes of a tab: the agents of the app, and Claude opened by hand. */
const readSign = (get: Getter, tab: Tab) => {
	const activity = get(agentActivityAtom);
	const claude = get(claudePanesAtom);
	const leaves = get(leavePanesAtom);

	return signOf({
		asks: get(asksAtom)
			.filter(({ paneId }) => tab.panes.some(({ id }) => id === paneId))
			.map(askKind),
		isLeave: tab.panes.some(({ id }) => leaves.has(id)),
		statuses: tab.panes
			.filter(({ agent, id }) => agent ?? claude.has(id))
			.map((pane) => agentStatus(pane, activity)),
		wanted: get(attentionAtom)[tab.id],
	});
};

/**
 * The sign of a tab. What happens in another tab draws nothing.
 *
 * @param tab - the tab
 *
 * @returns its sign; nothing when there is nothing to say
 */
export const useTabSign = (tab: Tab) =>
	useAtomValue(useMemo(() => atom((get) => readSign(get, tab)), [tab]));

/**
 * The sign of a group of tabs, for when it is folded.
 *
 * @param groupId - the group
 *
 * @returns the sign of the tab that asks most of the person
 */
export const useGroupSign = (groupId: string) =>
	useAtomValue(
		useMemo(
			() =>
				atom((get) =>
					signOfMany(
						get(workspaceAtom)
							.tabs.filter((tab) => tab.groupId === groupId)
							.map((tab) => readSign(get, tab)),
					),
				),
			[groupId],
		),
	);
