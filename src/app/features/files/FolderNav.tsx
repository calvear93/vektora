import { Button, type IconName, Tooltip } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { type MouseEvent } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ipc } from '../../ipc/ipc.ts';
import { recentFoldersAtom } from '../home/recents.store.ts';
import { MENU_ICONS } from '../menus/menu-icons.ts';
import { type MenuItem, showMenu } from '../menus/menu.model.ts';
import { placeAt } from './files-trail.model.ts';
import { nativePath, parentOf, tidyPath } from './files.model.ts';
import {
	folderTrailAtom,
	goHomeAtom,
	goToDirAtom,
	recentDirsAtom,
	stepDirAtom,
} from './files.store.ts';
import styles from './FilesPanel.module.css';

/** How many folders of before are offered. */
const RECENT = 6;

/**
 * What goes through the folders, as in a file manager: back, on, up, and to the folder
 * of the tab. The last one offers other places, with the other button of the mouse.
 *
 * @param props - folder nav props
 * @param props.path - the folder the tree starts at
 *
 * @returns folder nav
 */
export const FolderNav = ({ path }: { path: string }) => {
	const texts = useAppTexts().files;
	const trail = useAtomValue(folderTrailAtom);
	const recentDirs = useAtomValue(recentDirsAtom);
	const recentFolders = useAtomValue(recentFoldersAtom);
	const step = useSetAtom(stepDirAtom);
	const goTo = useSetAtom(goToDirAtom);
	const goHome = useSetAtom(goHomeAtom);
	const above = parentOf(path);

	const showPlaces = async (event: MouseEvent<HTMLElement>) => {
		event.preventDefault();

		const anchor = event.currentTarget;
		const [places, repository] = await Promise.all([
			ipc()
				.files.places()
				.catch(() => ({ desktop: null, home: null })),
			ipc()
				.files.root(path)
				.catch(() => path),
		]);
		const place = (
			id: string,
			icon: IconName,
			label: string,
			dir: string | null,
		): MenuItem[] =>
			dir ? [{ id, icon, label, onSelect: () => goTo(dir) }] : [];
		const recent = [
			...new Set([...recentDirs, ...recentFolders].map(tidyPath)),
		]
			.filter((dir) => dir !== path)
			.slice(0, RECENT);

		showMenu(
			anchor,
			[
				{
					id: 'home',
					icon: MENU_ICONS.placeHome,
					label: texts.goHome,
					onSelect: () => goHome(),
				},
				...place(
					'repository',
					MENU_ICONS.placeRepository,
					texts.repository,
					repository,
				),
				...place(
					'personal',
					MENU_ICONS.placePersonal,
					texts.personal,
					places.home,
				),
				...place(
					'desktop',
					MENU_ICONS.placeDesktop,
					texts.desktop,
					places.desktop,
				),
				...(recent.length > 0
					? ([{ type: 'separator' }] satisfies MenuItem[])
					: []),
				...recent.flatMap((dir) =>
					place(
						`recent-${dir}`,
						MENU_ICONS.placeFolder,
						nativePath(dir),
						dir,
					),
				),
			],
			{ label: texts.goTo },
		);
	};
	const tools = [
		{
			hint: `${texts.back} (Alt+←)`,
			icon: 'arrow-left',
			isOff: placeAt(trail, path, -1) === undefined,
			label: texts.back,
			onClick: () => step(-1),
		},
		{
			hint: `${texts.forward} (Alt+→)`,
			icon: 'arrow-right',
			isOff: placeAt(trail, path, 1) === undefined,
			label: texts.forward,
			onClick: () => step(1),
		},
		{
			hint: `${texts.up} (Alt+↑)`,
			icon: 'arrow-up',
			isOff: above === path,
			label: texts.up,
			onClick: () => goTo(above),
		},
		{
			hint: texts.goHome,
			icon: 'home',
			isOff: false,
			label: texts.goHome,
			onClick: () => goHome(),
		},
	] as const;

	return (
		<div className={styles.nav}>
			{tools.map(({ hint, icon, isOff, label, onClick }) => (
				<Tooltip content={hint} describes={false} key={icon}>
					<Button
						disabled={isOff}
						icon={icon}
						iconOnly
						onClick={onClick}
						onContextMenu={
							icon === 'home'
								? (event) => void showPlaces(event)
								: undefined
						}
						size='sm'
						variant='ghost'
					>
						{label}
					</Button>
				</Tooltip>
			))}
		</div>
	);
};
