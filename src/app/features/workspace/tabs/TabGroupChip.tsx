import { HoverCard, Icon } from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type TabsLayout } from '../../../layout/layout.model.ts';
import { lettersOf } from '../../look/letters.model.ts';
import { LookMark } from '../../look/LookMark.tsx';
import { showMenu } from '../../menus/menu.model.ts';
import { type TabGroup } from '../tabs.model.ts';
import {
	editingGroupAtom,
	renamingAtom,
	updateGroupAtom,
	workspaceAtom,
} from '../workspace.store.ts';
import { GroupCard } from './GroupCard.tsx';
import { GroupEditor } from './GroupEditor.tsx';
import { RenameInput } from './RenameInput.tsx';
import { SignBadge } from './SignBadge.tsx';
import { useTabMenus } from './tab-menu.hook.tsx';
import { colorProps } from './tab-color.model.ts';
import { useGroupSign } from './tab-sign.hook.ts';
import { tabDragAtom } from './tab-drag.store.ts';
import { groupMonogramsAtom } from './monogram.store.ts';
import rail from './rail.module.css';
import styles from './tabs.module.css';

export interface TabGroupChipProps {
	/** How many tabs it holds. */
	count: number;
	group: TabGroup;
	/** Where the tabs are. */
	layout?: TabsLayout;
}

/**
 * The name of a group of tabs, before them: a click folds its tabs away or shows
 * them again, a double click renames it, a right click opens its menu.
 *
 * @param props - tab group chip props
 *
 * @returns tab group chip
 */
export const TabGroupChip = ({ count, group, layout }: TabGroupChipProps) => {
	const texts = useAppTexts().tabs;
	const look = layout === 'rail' ? rail : styles;
	const menus = useTabMenus();
	const updateGroup = useSetAtom(updateGroupAtom);
	const editing = useAtomValue(editingGroupAtom);
	const [renaming, setRenaming] = useAtom(renamingAtom);
	const openMenu = (at: Parameters<typeof showMenu>[0]) =>
		showMenu(at, menus.groupMenu(group), {
			label: texts.menu(group.name),
		});

	const own = lettersOf(group.icon);
	const monograms = useAtomValue(groupMonogramsAtom);
	const { tabs } = useAtomValue(workspaceAtom);
	const dragged = useAtomValue(tabDragAtom);
	// what is dragged would go in it, and it was not of it
	const isJoined =
		dragged?.kind === 'tab' &&
		(dragged.into ?? dragged.place?.groupId) === group.id &&
		tabs.find(({ id }) => id === dragged.id)?.groupId !== group.id;
	const sign = useGroupSign(group.id);

	if (renaming === group.id)
		return (
			<RenameInput
				label={texts.nameOf(group.name)}
				onCancel={() => setRenaming(null)}
				onCommit={(name) => {
					updateGroup({ groupId: group.id, change: { name } });
					setRenaming(null);
				}}
				value={group.name}
			/>
		);

	return (
		<>
		<HoverCard
			className={look.groupHover}
			disabled={editing === group.id || dragged !== null}
			content={<GroupCard group={group} />}
			openDelay={600}
			side={layout ? 'right' : 'bottom'}
		>
			<button
				aria-expanded={!group.collapsed}
				aria-label={texts.groupOf(group.name, count)}
				className={look.group}
				{...colorProps(group.color)}
				data-group-id={group.id}
				data-joining={isJoined || undefined}
				onClick={() =>
					updateGroup({
						groupId: group.id,
						change: { collapsed: !group.collapsed },
					})
				}
				onContextMenu={openMenu}
				onDoubleClick={() => setRenaming(group.id)}
				onKeyDown={(event) => {
					if (event.key === 'F2') setRenaming(group.id);
					if (
						event.key === 'ContextMenu' ||
						(event.shiftKey && event.key === 'F10')
					) {
						event.preventDefault();
						openMenu(event.currentTarget);
					}
				}}
				type='button'
			>
				{group.icon && !(own && layout === 'rail') ? (
					<span
						className={
							layout === 'rail'
								? rail.groupMark
								: styles.groupIcon
						}
					>
						<LookMark icon={group.icon} />
					</span>
				) : layout === 'rail' ? (
					<span aria-hidden className={rail.groupMark} data-monogram>
						{own ?? monograms.get(group.id)?.letters}
					</span>
				) : (
					<span
						className={styles.swatch}
						data-small
						{...colorProps(group.color)}
					/>
				)}
				<span className={look.groupName}>{group.name}</span>
				{group.collapsed && (
					<span className={look.groupCount}>{count}</span>
				)}
				{/* folded, its tabs cannot say what they are at: the group does */}
				{group.collapsed && sign && (
					<span className={look.groupAlert}>
						<SignBadge sign={sign} />
					</span>
				)}
				<Icon name='chevron-down' />
			</button>
		</HoverCard>
		<GroupEditor group={group} isBeside={layout !== undefined} />
		</>
	);
};
