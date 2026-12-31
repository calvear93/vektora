import {
	Badge,
	Button,
	SettingsGroup,
	SettingsRow,
	Switch,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type ShellProfile } from '../../ipc/ipc.model.ts';
import { draftOf, updateDraftAtom } from '../../store/config.store.ts';
import { ListPager } from '../lists/ListPager.tsx';
import { usePages } from '../lists/pages.hook.ts';
import { MENU_ICONS } from '../menus/menu-icons.ts';
import { type MenuItem, showMenu } from '../menus/menu.model.ts';
import { ProfileIcon } from '../profile-icon/ProfileIcon.tsx';
import { useSortable } from '../sortable/sortable.hook.ts';
import { shift } from '../sortable/sortable.model.ts';
import { draftDefaultShellAtom } from '../workspace/workspace.store.ts';
import { ProfileDialog } from './ProfileDialog.tsx';
import { orderProfiles, saveProfile } from './profiles.model.ts';
import styles from './ProfilesSettings.module.css';

/** The profile the form starts from when a new one is added. */
const NEW_PROFILE: ShellProfile = {
	id: '',
	args: [],
	color: '',
	command: '',
	cwd: '',
	disabled: false,
	env: {},
	icon: '',
	label: '',
};

/**
 * The shell profiles: what a new terminal can run. Each one is a program with its
 * arguments, the folder it starts in and its environment; one of them is the default.
 * They are offered everywhere in the order they have here, which the person gives.
 *
 * @returns the options of the category
 */
export const ProfilesSettings = () => {
	const { profiles: texts, tabs } = useAppTexts();
	const shells = useAtomValue(draftOf('shells'))?.shells ?? [];
	const defaultShell = useAtomValue(draftDefaultShellAtom);
	const updateConfig = useSetAtom(updateDraftAtom);
	// the profile in the form; one with no id is a new one
	const [editing, setEditing] = useState<ShellProfile | null>(null);

	const setShells = (
		change: (profiles: readonly ShellProfile[]) => ShellProfile[],
	) =>
		updateConfig((config) => ({
			...config,
			shells: change(config.shells),
		}));

	const setOrder = (order: readonly string[]) =>
		void updateConfig((config) =>
			orderProfiles(config, order, defaultShell?.id),
		);
	const ids = shells.map(({ id }) => id);
	const { before, items, paging } = usePages(ids);
	// they are put in order inside of their page: the menu takes one to the next
	const sortable = useSortable(items, (order) =>
		setOrder(ids.toSpliced(before, order.length, ...order)),
	);
	const menuOf = (id: string, index: number): MenuItem[] => [
		{
			id: 'up',
			disabled: index === 0,
			icon: MENU_ICONS.moveUp,
			label: tabs.moveUp,
			onSelect: () => setOrder(shift(ids, id, -1)),
		},
		{
			id: 'down',
			disabled: index === ids.length - 1,
			icon: MENU_ICONS.moveDown,
			label: tabs.moveDown,
			onSelect: () => setOrder(shift(ids, id, 1)),
		},
	];

	return (
		<>
			<SettingsGroup title={texts.title}>
				<div className={styles.profiles} {...sortable.column}>
					{sortable.order.map((id, index) => {
						const profile = shells.find((shell) => shell.id === id);

						if (!profile) return null;

						return (
							<div
								className={styles.profile}
								key={id}
								onContextMenu={(event) =>
									showMenu(
										event,
										menuOf(id, before + index),
										{ label: profile.label },
									)
								}
								{...sortable.item(id)}
							>
								<Button
									className={styles.grip}
									icon='grip'
									iconOnly
									size='sm'
									variant='ghost'
									{...sortable.handle(id)}
								>
									{texts.reorder(
										profile.label,
										before + index + 1,
										shells.length,
									)}
								</Button>
								<ProfileIcon profile={profile} size={24} />
								<SettingsRow
									className={styles.row}
									hint={
										<code className={styles.command}>
											{[
												profile.command,
												...profile.args,
											].join(' ')}
										</code>
									}
									label={profile.label}
								>
									<span className={styles.actions}>
										{id === defaultShell?.id && (
											<Badge tone='info'>
												{texts.default}
											</Badge>
										)}
										<Button
											icon='edit'
											onClick={() => setEditing(profile)}
											size='sm'
											variant='ghost'
										>
											{texts.edit}
										</Button>
										<Switch
											aria-label={texts.enabled(
												profile.label,
											)}
											checked={!profile.disabled}
											onChange={(event) =>
												void setShells((profiles) =>
													saveProfile(profiles, {
														...profile,
														disabled:
															!event.target
																.checked,
													}),
												)
											}
										/>
									</span>
								</SettingsRow>
							</div>
						);
					})}
				</div>
				<ListPager {...paging} />
			</SettingsGroup>
			<Button
				icon='plus'
				onClick={() => setEditing(NEW_PROFILE)}
				variant='outlined'
			>
				{texts.add}
			</Button>

			<ProfileDialog onClose={() => setEditing(null)} profile={editing} />
		</>
	);
};
