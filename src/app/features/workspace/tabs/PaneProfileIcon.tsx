import { useAtomValue } from 'jotai';
import { configOf } from '../../../store/config.store.ts';
import { ProfileIcon } from '../../profile-icon/ProfileIcon.tsx';
import { type Pane } from '../tabs.model.ts';

interface PaneProfileIconProps {
	pane: Pane;
	className?: string;
	size?: number;
}

/**
 * The icon of what a terminal runs: the one of its profile, as it is now; of its
 * command, when the profile is gone.
 *
 * @param props - pane profile icon props
 *
 * @returns pane profile icon
 */
export const PaneProfileIcon = ({
	className,
	pane,
	size = 16,
}: PaneProfileIconProps) => {
	const shells = useAtomValue(configOf('shells'))?.shells;

	return (
		<ProfileIcon
			className={className}
			profile={
				shells?.find(({ id }) => id === pane.profileId) ?? pane.launch
			}
			size={size}
		/>
	);
};
