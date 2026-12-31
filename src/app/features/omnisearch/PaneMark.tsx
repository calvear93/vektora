import { useAtomValue } from 'jotai';
import { restingLook, useAgentLook } from '../agents/agent-look.hook.ts';
import { AgentAvatar } from '../agents/avatar/AgentAvatar.tsx';
import { type Pane, showsClaude } from '../workspace/tabs.model.ts';
import { PaneProfileIcon } from '../workspace/tabs/PaneProfileIcon.tsx';
import { workspaceAtom } from '../workspace/workspace.store.ts';
import { configOf } from '../../store/config.store.ts';

/**
 * What an open agent or terminal is told by: the avatar of the agent with what it is
 * at, or the icon of the profile. It only decorates: its name and state are beside it.
 *
 * @param props - pane mark props
 * @param props.pane - the pane
 *
 * @returns pane mark
 */
export const PaneMark = ({ pane }: { pane: Pane }) => {
	const isUsual =
		useAtomValue(configOf('window'))?.window.claudeTabIcon === true;
	const tab = useAtomValue(workspaceAtom).tabs.find(({ panes }) =>
		panes.some(({ id }) => id === pane.id),
	);
	// a Claude opened by hand, as its tab shows it
	const look =
		useAgentLook(pane, showsClaude(tab ?? {}, isUsual)) ??
		restingLook(tab, pane);

	return look ? (
		<AgentAvatar
			figure={look.figure}
			gesture={look.gesture}
			mood={look.status}
			size={20}
		/>
	) : (
		<PaneProfileIcon pane={pane} size={20} />
	);
};
