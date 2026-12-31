import { Button, Input, Popover } from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { giveKeyboard } from '../../terminal/terminal-focus.ts';
import { TAB_COLORS, type TabGroup } from '../tabs.model.ts';
import {
	activePaneAtom,
	closeGroupAtom,
	editingGroupAtom,
	openTerminalAtom,
	ungroupAtom,
	updateGroupAtom,
} from '../workspace.store.ts';
import { colorPickAtom } from './TabColorDialog.tsx';
import { colorProps } from './tab-color.model.ts';
import styles from './GroupEditor.module.css';

/**
 * What a group just made is given, beside its name: a name, a colour, one more tab. What
 * is chosen is seen in the bar as it is; Enter, Escape or a press elsewhere closes it.
 *
 * @param props - group editor props
 * @param props.group - the group
 * @param props.isBeside - whether the tabs go down a side: it opens next to them
 *
 * @returns group editor; nothing while the group is not the one being edited
 */
export const GroupEditor = ({
	group,
	isBeside = false,
}: {
	group: TabGroup;
	isBeside?: boolean;
}) => {
	const texts = useAppTexts().tabs;
	const [editing, setEditing] = useAtom(editingGroupAtom);
	const active = useAtomValue(activePaneAtom);
	const updateGroup = useSetAtom(updateGroupAtom);
	const openTerminal = useSetAtom(openTerminalAtom);
	const ungroup = useSetAtom(ungroupAtom);
	const closeGroup = useSetAtom(closeGroupAtom);
	const pickColor = useSetAtom(colorPickAtom);
	// what is written, also while it is empty: a group always has a name
	const [name, setName] = useState(group.name);

	if (editing !== group.id) return null;

	const close = () => setEditing(null);
	const done = () => {
		close();
		if (active) giveKeyboard(active.id);
	};
	const isOther = group.color.startsWith('#');

	return (
		<Popover
			className={isBeside ? styles.beside : styles.under}
			label={texts.editGroup}
			onOpenChange={(isOpen) => {
				if (!isOpen) close();
			}}
			open
			// it hangs from the name of the group, which is its own button
			renderTrigger={() => null}
		>
			<Input
				aria-label={texts.nameOf(group.name)}
				data-rename
				onChange={(event) => {
					setName(event.target.value);
					updateGroup({
						groupId: group.id,
						change: { name: event.target.value },
					});
				}}
				onFocus={(event) => event.target.select()}
				onKeyDown={(event) => {
					// Escape closes the popover by itself, and the keyboard goes back
					if (event.key === 'Escape' || event.key === 'Enter') {
						event.preventDefault();
						done();
					}
					// the keys of a name are not shortcuts of the app
					event.stopPropagation();
				}}
				size='sm'
				spellCheck={false}
				value={name}
			/>
			<div aria-label={texts.color} className={styles.colors} role='group'>
				{TAB_COLORS.map((color) => (
					<button
						{...colorProps(color)}
						aria-label={texts.colors[color]}
						aria-pressed={group.color === color}
						key={color}
						onClick={() =>
							updateGroup({
								groupId: group.id,
								change: { color },
							})
						}
						title={texts.colors[color]}
						type='button'
					/>
				))}
				<button
					{...colorProps(isOther ? group.color : undefined)}
					aria-label={texts.otherColor}
					aria-pressed={isOther}
					data-any={isOther ? undefined : true}
					onClick={() => {
						close();
						pickColor({
							current: group.color,
							apply: (color) =>
								updateGroup({
									groupId: group.id,
									change: { color },
								}),
						});
					}}
					title={texts.otherColor}
					type='button'
				/>
			</div>
			<div className={styles.actions}>
				<Button
					icon='plus'
					onClick={() => {
						close();
						openTerminal(undefined, undefined, {
							groupId: group.id,
						});
					}}
					size='sm'
					variant='ghost'
				>
					{texts.newTabInGroup}
				</Button>
				<Button
					icon='minus'
					onClick={() => {
						done();
						ungroup(group.id);
					}}
					size='sm'
					variant='ghost'
				>
					{texts.ungroup}
				</Button>
				<Button
					icon='close'
					onClick={() => {
						close();
						closeGroup(group.id);
					}}
					size='sm'
					variant='ghost'
				>
					{texts.closeGroup}
				</Button>
			</div>
		</Popover>
	);
};
