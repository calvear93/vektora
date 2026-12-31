import { Button, Tooltip } from '#libs/ui-core';
import { useAtom, useAtomValue } from 'jotai';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { isDropTargetAtom } from '../tab-transfer.store.ts';
import { tabRailWideAtom } from '../workspace.store.ts';
import { FilesButton } from './FilesButton.tsx';
import { NewTabButton } from './NewTabButton.tsx';
import { TabHistoryButton } from './TabHistoryButton.tsx';
import { TabList } from './TabList.tsx';
import styles from './tabs.module.css';

/**
 * The tabs down the side of the window: each with its folder, the groups folding
 * away. It narrows to icons alone.
 *
 * @returns tab rail
 */
export const TabRail = () => {
	const texts = useAppTexts();
	const [isWide, setWide] = useAtom(tabRailWideAtom);
	const isDropTarget = useAtomValue(isDropTargetAtom);

	return (
		<nav
			aria-label={texts.tabs.rail}
			className={styles.rail}
			data-drop-target={isDropTarget || undefined}
			data-narrow={isWide ? undefined : ''}
		>
			<div className={styles.railHead}>
				<h2 className={styles.railTitle}>{texts.tabs.rail}</h2>
				<FilesButton />
				<TabHistoryButton />
				<NewTabButton />
				<Tooltip
					content={
						isWide ? texts.tabs.collapseRail : texts.tabs.expandRail
					}
					describes={false}
				>
					<Button
						aria-pressed={!isWide}
						icon='panel-left'
						iconOnly
						onClick={() => void setWide(!isWide)}
						size='sm'
						variant='ghost'
					>
						{isWide
							? texts.tabs.collapseRail
							: texts.tabs.expandRail}
					</Button>
				</Tooltip>
			</div>
			<TabList layout='side' />
		</nav>
	);
};
