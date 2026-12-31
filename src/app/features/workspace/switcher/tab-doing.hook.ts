import { useAtomValue } from 'jotai';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { agentStatus } from '../../agents/agents.model.ts';
import {
	agentActivityAtom,
	agentDetailAtom,
	agentWorkersAtom,
	tellingPanesAtom,
} from '../../agents/agents.store.ts';
import { gestureAtWork } from '../../agents/avatar/avatar.model.ts';
import { namingPane, type Tab } from '../tabs.model.ts';

/**
 * What a tab is at, in a few words: what its agent does or asks, whether what a terminal
 * runs has ended, or what kind of thing it holds.
 *
 * @param tab - the tab
 *
 * @returns the words
 */
export const useTabDoing = (tab: Tab): string => {
	const { agents, avatars, tabCard } = useAppTexts();
	const activity = useAtomValue(agentActivityAtom);
	const details = useAtomValue(agentDetailAtom);
	const workers = useAtomValue(agentWorkersAtom);
	const telling = useAtomValue(tellingPanesAtom);
	const pane = namingPane(tab);
	const teller = pane.agent?.id ?? pane.id;

	if (pane.agent || activity[teller]) {
		const status = agentStatus(pane, activity);
		const said = details[teller];
		const gesture =
			status === 'working'
				? gestureAtWork(said, {
						isLeading: Boolean(workers[teller]?.length),
						tells: Boolean(pane.agent) || telling.has(teller),
					})
				: undefined;

		if (gesture) return avatars.doing[gesture];

		return status === 'waiting' && said
			? `${agents.status.waiting}: ${said}`
			: agents.status[status];
	}
	if (pane.kind === 'terminal' && pane.exitCode !== undefined)
		return tabCard.ended(pane.exitCode);

	return tabCard.kinds[pane.kind];
};
