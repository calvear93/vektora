import { useAtomValue } from 'jotai';
import { type CSSProperties, Fragment, useRef } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { SLIDES, useSlide } from '../../drag/slide.hook.ts';
import { isDropTargetAtom } from '../tab-transfer.store.ts';
import {
	mainTab,
	type Tab,
	type TabSection,
	tabSections,
	type Workspace,
} from '../tabs.model.ts';
import { workspaceAtom } from '../workspace.store.ts';
import { colorProps } from './tab-color.model.ts';
import { useTabDrag } from './tab-drag.hook.ts';
import { INCOMING, shownWorkspaceAtom, tabDragAtom } from './tab-drag.store.ts';
import { TabGroupChip } from './TabGroupChip.tsx';
import { TabItem } from './TabItem.tsx';
import styles from './tabs.module.css';

/**
 * The tabs a section shows: all of them, or of a folded group only the current one,
 * the favourites, and the one being dragged into it. The files under a tab that has them
 * folded are shown the same way.
 *
 * @param section - a group of tabs, or a loose tab
 * @param workspace - the tabs
 * @param draggedId - what is being dragged
 *
 * @returns the tabs on show
 */
export const shownTabs = (
	{ group, tabs }: TabSection,
	workspace: Workspace,
	draggedId?: string,
): Tab[] => {
	const current = mainTab(workspace)?.id;

	return tabs.filter(
		({ id, isStarred, parentId }) =>
			isStarred ||
			id === current ||
			id === draggedId ||
			!(
				group?.collapsed ||
				(parentId &&
					workspace.tabs.find((tab) => tab.id === parentId)?.isFolded)
			),
	);
};

/**
 * What tells whether a tab or a group was closed, and not just folded away.
 *
 * @param workspace - the tabs there are
 *
 * @returns whether the one with an id is not among them
 */
export const closedIn =
	({ groups, tabs }: Workspace) =>
	(id: string) =>
		![...groups, ...tabs].some((one) => one.id === id);

/**
 * How many files are under a tab.
 *
 * @param workspace - the tabs
 * @param tabId - the tab
 *
 * @returns the count
 */
export const filesUnder = ({ tabs }: Workspace, tabId: string) =>
	tabs.filter(({ parentId }) => parentId === tabId).length;

/**
 * What the bar shows, as a text: the others slide to their places when it changes.
 *
 * @param sections - the sections, in order
 * @param shown - the tabs a section shows
 *
 * @returns the order
 */
export const barOrder = (
	sections: readonly TabSection[],
	shown: (section: TabSection) => Tab[],
) =>
	sections
		.map((section) =>
			[section.group?.id, ...shown(section).map(({ id }) => id)].join(
				' ',
			),
		)
		.join('\n');

/**
 * The tabs along the title bar, each group behind its name.
 *
 * @returns tab strip
 */
export const TabStrip = () => {
	const texts = useAppTexts();
	const strip = useRef<HTMLDivElement>(null);
	const workspace = useAtomValue(shownWorkspaceAtom);
	const dragged = useAtomValue(tabDragAtom);
	const drag = useTabDrag('x');
	const isGone = closedIn(useAtomValue(workspaceAtom));
	const isDropTarget = useAtomValue(isDropTargetAtom);
	const sections = tabSections(workspace);
	const current = mainTab(workspace)?.id;
	const shown = (section: TabSection) =>
		shownTabs(section, workspace, dragged?.id ?? INCOMING);

	useSlide(strip, barOrder(sections, shown), { axis: 'x', isGone });

	return (
		<div
			aria-label={texts.titleBar.tabs}
			className={styles.strip}
			data-tab-bar='x'
			data-drop-target={isDropTarget || undefined}
			data-tauri-drag-region
			// it has no bar: the wheel goes along the tabs that do not fit
			onWheel={(event) => {
				event.currentTarget.scrollLeft += event.deltaY;
			}}
			ref={strip}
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
						layout='top'
						tab={tab}
					/>
				));

				// by its tab and not by its place: what is after a group that goes is
				// not drawn anew
				if (!group)
					return <Fragment key={section.tabs[0].id}>{tabs}</Fragment>;

				const { style, ...color } = colorProps(group.color);

				return (
					<div
						{...color}
						className={styles.stripGroup}
						data-group-section={group.id}
						data-lifted={dragged?.id === group.id || undefined}
						key={group.id}
						style={
							{
								...style,
								'--group-tabs': tabs.length,
							} as CSSProperties
						}
						{...{ [SLIDES]: group.id }}
					>
						<TabGroupChip
							count={section.tabs.length}
							group={group}
						/>
						{tabs}
					</div>
				);
			})}
		</div>
	);
};
