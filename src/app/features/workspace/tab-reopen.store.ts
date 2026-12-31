import { atom } from 'jotai';
import { agentPaneAtom } from '../agents/agents.store.ts';
import { tabHistoryAtom } from './tab-history.store.ts';
import { importTab, type NewPane } from './tabs.model.ts';
import {
	defaultShellAtom,
	restoredPane,
	shellsAtom,
	workspaceAtom,
} from './workspace.store.ts';

/**
 * Opens a closed tab again, the last one when none is named: its looks, its panes and
 * the group it was in, if it is still there. Its processes are not what comes back: a
 * terminal is a new shell in its folder, and an agent, a new conversation that was
 * told nothing yet.
 */
export const reopenTabAtom = atom(null, async (get, set, id?: string) => {
	const history = get(tabHistoryAtom);
	const entry = id ? history.find((other) => other.id === id) : history[0];

	if (!entry) return;

	// asked for twice, it opens once
	set(
		tabHistoryAtom,
		history.filter((other) => other !== entry),
	);

	const {
		groupId,
		id: _,
		layout,
		panes: saved,
		parentId,
		...look
	} = entry.tab;
	const panes: NewPane[] = [];

	for (const pane of saved) {
		const restored = pane.agent
			? await set(agentPaneAtom, {
					...pane.agent,
					// the one it had, and not the one its folder has now
					accountId: pane.accountId ?? '',
				})
			: restoredPane(get(shellsAtom), get(defaultShellAtom), pane);

		if (restored) panes.push(restored);
	}

	const workspace = get(workspaceAtom);

	const reopened = importTab(
		workspace,
		{
			active: 0,
			group: workspace.groups.find((group) => group.id === groupId),
			// only when every pane came back: the places are theirs
			layout: panes.length === saved.length ? layout : undefined,
			look,
			panes,
		},
		() => crypto.randomUUID(),
	).workspace;

	set(workspaceAtom, {
		...reopened,
		// under the tab it was, if that one is still here
		tabs: reopened.tabs.map((tab) =>
			parentId && tab.id === reopened.activeTabId
				? { ...tab, parentId }
				: tab,
		),
	});
});
