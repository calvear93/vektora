import { useAppTexts } from '../../../i18n/texts.hook.ts';
import {
	useTabAgentLook,
	useTabHarnessIcon,
} from '../../agents/agent-look.hook.ts';
import { AgentAvatar } from '../../agents/avatar/AgentAvatar.tsx';
import { PageIcon } from '../../browser/PageIcon.tsx';
import { FileIcon } from '../../file-icon/FileIcon.tsx';
import { LookMark } from '../../look/LookMark.tsx';
import {
	isPlainTerminal,
	namingPane,
	type Tab,
	tabIcon,
} from '../tabs.model.ts';
import { PaneProfileIcon } from './PaneProfileIcon.tsx';

export interface TabMarkProps {
	tab: Tab;
	className?: string;
	/** How large the avatar of an agent is. */
	size?: 20 | 32;
}

/**
 * What a tab is told by: what the person gave it, and when they gave it nothing the
 * avatar of its agent or the icon of its harness, the icon of its program or of its file, or the one of its kind.
 *
 * @param props - tab mark props
 *
 * @returns tab mark
 */
export const TabMark = ({ className, size = 20, tab }: TabMarkProps) => {
	const texts = useAppTexts().agents;
	const pane = namingPane(tab);
	const look = useTabAgentLook(tab);
	const harnessIcon = useTabHarnessIcon(tab);

	if (look)
		return (
			<AgentAvatar
				figure={look.figure}
				gesture={look.gesture}
				label={look.isResting ? undefined : texts.status[look.status]}
				mood={look.status}
				size={size}
			/>
		);
	if (isPlainTerminal(tab))
		return <PaneProfileIcon className={className} pane={pane} />;
	if (pane.kind === 'document' && pane.document && !tab.icon)
		return <FileIcon className={className} path={pane.document.path} />;

	if (pane.kind === 'browser' && !tab.icon)
		return <PageIcon className={className} id={pane.id} />;

	return (
		<LookMark className={className} icon={harnessIcon ?? tabIcon(tab)} />
	);
};
