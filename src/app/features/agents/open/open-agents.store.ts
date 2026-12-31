import { atom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { harnessOfPane } from '../agent-look.hook.ts';
import { agentStatus } from '../agents.model.ts';
import {
	agentActivityAtom,
	agentSinceAtom,
	claudePanesAtom,
	harnessesAtom,
} from '../agents.store.ts';
import { workspaceAtom } from '../../workspace/workspace.store.ts';
import { type OpenAgent } from './open-agents.model.ts';

/** How the agents are listed, in the panel and in their window; remembered. */
export const agentsViewAtom = atomWithStorage<'harness' | 'state'>(
	'vektora.agents-view',
	'state',
);

/** Every agent of the window, in the order of the tabs. */
export const openAgentsAtom = atom((get): OpenAgent[] => {
	const activity = get(agentActivityAtom);
	const since = get(agentSinceAtom);
	const claude = get(claudePanesAtom);
	const harnesses = get(harnessesAtom);

	return get(workspaceAtom)
		.tabs.flatMap(({ panes }) => panes)
		.filter(
			(pane) =>
				pane.agent ||
				(claude.has(pane.id) && pane.exitCode === undefined),
		)
		.map((pane) => {
			const id = pane.agent?.id ?? pane.id;

			return {
				id,
				harness: harnessOfPane(harnesses, pane),
				pane,
				since: since[id],
				status: agentStatus(pane, activity),
			};
		});
});
