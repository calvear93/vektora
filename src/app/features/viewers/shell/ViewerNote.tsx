import { Icon, type IconName } from '#libs/ui-core';
import { type ReactNode } from 'react';
import styles from './ViewerNote.module.css';

/** Props of what a viewer says when it has nothing to show. */
export interface ViewerNoteProps {
	/** What is said. */
	children: ReactNode;
	icon: IconName;
	/** What can be done about it. */
	action?: ReactNode;
	/** Whether something went wrong. */
	isError?: boolean;
}

/**
 * What a viewer says when it cannot show what it was given, or when there is nothing
 * in it: the same in all of them.
 *
 * @param props - viewer note props
 *
 * @returns viewer note
 */
export const ViewerNote = ({
	action,
	children,
	icon,
	isError,
}: ViewerNoteProps) => (
	<div
		className={styles.note}
		data-tone={isError ? 'error' : undefined}
		role={isError ? 'alert' : undefined}
	>
		<span className={styles.icon}>
			<Icon name={icon} />
		</span>
		<p>{children}</p>
		{action}
	</div>
);
