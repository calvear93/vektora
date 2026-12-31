import { Button, Tooltip } from '#libs/ui-core';
import { type ReactNode, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { FileIcon } from '../../file-icon/FileIcon.tsx';
import { type MenuItem, showMenu } from '../../menus/menu.model.ts';
import { PaneClose } from '../../workspace/pane-close/PaneClose.tsx';
import { BarSlot } from './bar-slot.context.ts';
import styles from './ViewerShell.module.css';

/** Props of what every viewer is drawn in. */
export interface ViewerShellProps {
	/** What is shown. */
	name: string;
	/** What it shows, under its bar. */
	children: ReactNode;
	/** What can be done with it, at the end of its bar. */
	actions?: ReactNode;
	/** Where it is: it gives way before the name does. */
	folder?: string;
	/** What its name says when it is pointed at: its whole path. */
	hint?: string;
	/** What is before its name: what shows the list beside it. */
	lead?: ReactNode;
	/** What is said about it, after its name: not saved, cut short. */
	marks?: ReactNode;
	/** What is done with it now and then. */
	menu?: readonly MenuItem[];
	/** What that menu is called, when it is of more than the file. */
	menuLabel?: string;
	/** The path its icon is chosen by; without it, no icon. */
	path?: string;
	/** How it is looked at, before what can be done with it. */
	views?: ReactNode;
}

/**
 * What every viewer is drawn in: one bar, the same in all of them, and what is shown
 * under it. Before the end of the bar goes what each one brings of its own (`BarTools`):
 * a search, the pages, what runs a notebook. With little room those take a line of
 * their own, and nothing is cut.
 *
 * @param props - viewer shell props
 *
 * @returns viewer shell
 */
export const ViewerShell = ({
	actions,
	children,
	folder,
	hint,
	lead,
	marks,
	menu,
	menuLabel,
	name,
	path,
	views,
}: ViewerShellProps) => {
	const texts = useAppTexts();
	const moreLabel = menuLabel ?? texts.viewers.more;
	const [slot, setSlot] = useState<HTMLElement | null>(null);

	return (
		<BarSlot value={slot}>
			<header className={styles.head} data-viewer-bar=''>
				<div className={styles.bar}>
					{lead}
					<span className={styles.name} title={hint}>
						{path !== undefined && <FileIcon path={path} />}
						<strong>{name}</strong>
						{folder && (
							<span className={styles.folder}>
								<bdi>{folder}</bdi>
							</span>
						)}
					</span>
					{marks && <span className={styles.marks}>{marks}</span>}
					<div className={styles.tools} ref={setSlot} />
					<div className={styles.end}>
						{views}
						{actions}
						{menu && menu.length > 0 && (
							<Tooltip content={moreLabel} describes={false}>
								<Button
									icon='more'
									iconOnly
									onClick={(event) =>
										showMenu(
											event.currentTarget,
											[...menu],
											{ label: moreLabel },
										)
									}
									size='sm'
									variant='ghost'
								>
									{moreLabel}
								</Button>
							</Tooltip>
						)}
						<PaneClose />
					</div>
				</div>
			</header>
			{children}
		</BarSlot>
	);
};
