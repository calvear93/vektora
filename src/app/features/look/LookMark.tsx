import { AnyIcon } from '#libs/ui-core';
import { lettersOf } from './letters.model.ts';
import styles from './look.module.css';

export interface LookMarkProps {
	/** What the person chose: an icon of the kit, or letters. */
	icon: string;
	className?: string;
}

/**
 * What a tab or a group was given to be told by: its icon, or its letters.
 *
 * @param props - look mark props
 *
 * @returns look mark
 */
export const LookMark = ({ className, icon }: LookMarkProps) => {
	const letters = lettersOf(icon);

	return letters ? (
		<span
			aria-hidden
			className={`${styles.letters} ${className ?? ''}`}
			data-letters={letters.length}
		>
			{letters}
		</span>
	) : (
		<AnyIcon className={className} name={icon} size='sm' usual='terminal' />
	);
};
