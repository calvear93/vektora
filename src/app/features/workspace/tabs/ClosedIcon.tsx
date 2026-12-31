import { Icon } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { FileIcon } from '../../file-icon/FileIcon.tsx';
import { LookMark } from '../../look/LookMark.tsx';
import { ProfileIcon } from '../../profile-icon/ProfileIcon.tsx';
import { type ClosedTab } from '../tab-history.model.ts';
import { shellsAtom } from '../workspace.store.ts';

/**
 * The icon of a closed tab: the one it was given, or the one of its first pane.
 *
 * @param props - the closed tab
 *
 * @returns closed tab icon
 */
export const ClosedIcon = ({ tab }: Pick<ClosedTab, 'tab'>) => {
	const shells = useAtomValue(shellsAtom);
	const [pane] = tab.panes;
	const shell = shells.find(({ id }) => id === pane.profileId);

	if (tab.icon) return <LookMark icon={tab.icon} />;
	if (pane.url) return <Icon name='globe' size='sm' />;
	if (pane.agent) return <Icon name='bot' size='sm' />;
	if (pane.file) return <FileIcon path={pane.file} />;

	return shell ? (
		<ProfileIcon profile={shell} />
	) : (
		<Icon name='terminal' size='sm' />
	);
};
