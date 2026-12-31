import { useAtom, useAtomValue } from 'jotai';
import { type CSSProperties, useRef } from 'react';
import { TabRail } from '../../features/workspace/tabs/TabRail.tsx';
import {
	tabRailWideAtom,
	tabsLayoutAtom,
} from '../../features/workspace/workspace.store.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { BAR_WIDTH, TABS_COLUMN_WIDTH } from '../layout.model.ts';
import { tabsColumnWidthAtom } from '../layout.store.ts';
import { WidthHandle } from '../WidthHandle.tsx';
import styles from '../side-bar/SideBar.module.css';

/** The width of the column when it shows the tabs as icons alone. */
const NARROW = 56;

/** Dragged to less than this, the column goes down to the icons. */
const FOLDS_UNDER = 140;

/**
 * The tabs, down the side of the window, in a column of their own: whatever the side
 * bars show, they stay where they are. Its inner edge drags its width: far in, only the icons are
 * left, and back out their names come back. Pressed twice, it takes its usual width.
 *
 * @returns the column; nothing when the settings put the tabs at the top
 */
export const TabsColumn = () => {
	const texts = useAppTexts().layout;
	const layout = useAtomValue(tabsLayoutAtom);
	const [isWide, setWide] = useAtom(tabRailWideAtom);
	const [width, setWidth] = useAtom(tabsColumnWidthAtom);
	const column = useRef<HTMLElement>(null);

	if (layout !== 'side') return null;

	const resize = (next: number) => {
		setWide(next >= FOLDS_UNDER);
		if (next >= FOLDS_UNDER) setWidth(next);
	};

	/** Between the icons and its least width there is nothing: a step goes over it. */
	const step = (next: number) => {
		const isDragged = column.current?.hasAttribute('data-resizing');

		if (isDragged) resize(next);
		else if (isWide) resize(next < BAR_WIDTH.min ? NARROW : next);
		else if (next > NARROW) resize(BAR_WIDTH.min);
	};

	return (
		<aside
			aria-label={texts.tabsColumn}
			className={styles.bar}
			data-column='tabs'
			data-narrow={!isWide || undefined}
			data-open
			ref={column}
			style={
				{
					'--bar-width': `${isWide ? width : NARROW}px`,
				} as CSSProperties
			}
		>
			<div className={styles.inner}>
				<div className={styles.view}>
					<TabRail />
				</div>
			</div>
			<WidthHandle
				bar={column}
				grows='right'
				label={texts.resize(texts.tabsColumn)}
				max={BAR_WIDTH.max}
				min={NARROW}
				onReset={() => resize(TABS_COLUMN_WIDTH)}
				onResize={step}
				value={isWide ? width : NARROW}
			/>
		</aside>
	);
};
