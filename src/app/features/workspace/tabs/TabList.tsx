import { useAtomValue } from 'jotai';
import { Fragment, useRef } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { SLIDES, useSlide } from '../../drag/slide.hook.ts';
import { mainTab, type TabSection, tabSections } from '../tabs.model.ts';
import { workspaceAtom } from '../workspace.store.ts';
import rail from './rail.module.css';
import { colorProps } from './tab-color.model.ts';
import { useTabDrag } from './tab-drag.hook.ts';
import { INCOMING, shownWorkspaceAtom, tabDragAtom } from './tab-drag.store.ts';
import { TabGroupChip } from './TabGroupChip.tsx';
import { TabItem } from './TabItem.tsx';
import { barOrder, closedIn, filesUnder, shownTabs } from './TabStrip.tsx';
import styles from './tabs.module.css';

export interface TabListProps {
	/** In a column with their names, or in the rail of icons. */
	layout: 'rail' | 'side';
}

/**
 * The tabs one under another, the ones of a group on a ground of its colour.
 *
 * @param props - tab list props
 *
 * @returns tab list
 */
export const TabList = ({ layout }: TabListProps) => {
	const texts = useAppTexts();
	const list = useRef<HTMLDivElement>(null);
	const workspace = useAtomValue(shownWorkspaceAtom);
	const dragged = useAtomValue(tabDragAtom);
	const drag = useTabDrag('y');
	const isGone = closedIn(useAtomValue(workspaceAtom));
	const look = layout === 'rail' ? rail : styles;
	const sections = tabSections(workspace);
	const current = mainTab(workspace)?.id;
	const shown = (section: TabSection) =>
		shownTabs(section, workspace, dragged?.id ?? INCOMING);

	useSlide(list, barOrder(sections, shown), { axis: 'y', isGone });

	return (
		<div
			aria-label={texts.titleBar.tabs}
			aria-orientation='vertical'
			className={look.railList}
			data-tab-bar='y'
			ref={list}
			role='tablist'
			{...drag}
		>
			{sections.map((section) => {
				const { group } = section;
				const tabs = shown(section).map((tab) => (
					<TabItem
						files={filesUnder(workspace, tab.id)}
						groupColor={group?.color}
						isActive={tab.id === current}
						key={tab.id}
						layout={layout}
						tab={tab}
					/>
				));

				return group ? (
					<div
						{...colorProps(group.color)}
						className={look.railGroup}
						data-group-section={group.id}
						data-lifted={dragged?.id === group.id || undefined}
						key={group.id}
						{...{ [SLIDES]: group.id }}
					>
						<TabGroupChip
							count={section.tabs.length}
							group={group}
							layout={layout}
						/>
						{tabs}
					</div>
				) : (
					// by its tab and not by its place: what is after a group that
					// goes is not drawn anew
					<Fragment key={section.tabs[0].id}>{tabs}</Fragment>
				);
			})}
		</div>
	);
};
