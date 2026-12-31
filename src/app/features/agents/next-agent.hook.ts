import { toast } from '#libs/ui-core';
import { useStore } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { useGoToPane } from '../workspace/go-to-pane.hook.ts';
import { activePaneAtom, workspaceAtom } from '../workspace/workspace.store.ts';
import { agentStatus, nextWaiting } from './agents.model.ts';
import { agentActivityAtom } from './agents.store.ts';
import { attentionAtom } from './attention/attention.store.ts';

/**
 * Goes to who wants the person: first the agents that ask something, then the tabs
 * with something that was not looked at.
 *
 * @returns what goes to the next one
 */
export const useNextAgent = () => {
	const texts = useAppTexts().agents;
	const store = useStore();
	const goTo = useGoToPane();

	// read when it is asked for: nothing is drawn again as agents work
	return () => {
		const { tabs } = store.get(workspaceAtom);
		const activity = store.get(agentActivityAtom);
		const wanted = store.get(attentionAtom);
		const current = store.get(activePaneAtom)?.id;
		const panes = tabs.flatMap((tab) =>
			tab.panes.map((pane) => ({ pane, tabId: tab.id })),
		);
		const ids = panes.map(({ pane }) => pane.id);
		const of = (id: string) => panes.find(({ pane }) => pane.id === id)!;
		const next =
			nextWaiting(
				ids,
				current,
				(id) => agentStatus(of(id).pane, activity) === 'waiting',
			) ?? nextWaiting(ids, current, (id) => of(id).tabId in wanted);

		if (next) goTo(next);
		else toast(texts.noneWaiting);
	};
};
