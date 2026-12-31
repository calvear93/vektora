import { Icon } from '../../icon/Icon.tsx';
import { type IconName } from '../../icon/icon.registry.ts';
import { TONE_ICONS } from '../../internal/tone.ts';
import { type DialogTone } from './dialogs.context.ts';
import styles from './AlertDialog.module.css';

/** What each tone shows when the question has no icon of its own. */
const ICONS: Record<DialogTone, IconName> = {
	...TONE_ICONS,
	danger: 'alert-triangle',
	neutral: 'help',
};

export interface DialogIconProps {
	tone: DialogTone;
	/** What is asked about, drawn: what is deleted, sent, written. */
	icon?: IconName;
}

/**
 * What a dialog is about, on a soft round ground of its tone: the state is not told by
 * a colour alone. Shared by the three dialogs of the questions, and not part of the
 * kit's API.
 *
 * @returns icon of the dialog
 */
export const DialogIcon = ({ icon, tone }: DialogIconProps) => (
	<span aria-hidden className={styles.icon} data-tone={tone}>
		<Icon name={icon ?? ICONS[tone]} size='lg' />
	</span>
);
