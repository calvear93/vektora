import { Icon, type IconName, useTheme } from '#libs/ui-core';
import { atom, useAtomValue } from 'jotai';
import { unwrap } from 'jotai/utils';
import { configAtom } from '../../store/config.store.ts';
import { readExplorer } from '../files/explorer-look.model.ts';
import { fileIconOf, folderIconOf } from './file-icon.model.ts';
import { folderToneOf, PLAIN_FOLDER } from './folder-tone.model.ts';
import { isPackId, packIconOf, packSource, readPack } from './icon-packs.ts';
import styles from './FileIcon.module.css';

/** The pack files are drawn with. */
const iconsAtom = atom(
	(get) => readExplorer(get(configAtom)?.window.explorer).icons,
);

/** What folders are drawn as. */
const foldersAtom = atom(
	(get) => readExplorer(get(configAtom)?.window.explorer).folders,
);

/** The pack in use, once it is read: none while it is, and `false` for the app's own. */
const packAtom = unwrap(
	atom(async (get) => {
		const id = get(iconsAtom);
		const pack = isPackId(id) ? await readPack(id) : undefined;

		return isPackId(id) && pack ? { id, pack } : (false as const);
	}),
	(before) => before ?? null,
);

/** What no pack knows: the files of IRIS, which they take for another language's. */
const isOurs = (icon: string) => icon.endsWith('objectscript');

export interface FileIconProps {
	/** The path or the name of the file. */
	path: string;
	className?: string;
	/** What is drawn when the person wants plain icons. Default: a sheet. */
	fallback?: IconName;
	isFolder?: boolean;
	/** Whether the folder is open. */
	isOpen?: boolean;
	/** Whether it may be left out, when the person wants a list with none. */
	isOptional?: boolean;
	size?: 'md' | 'sm' | 'xs';
}

/** A folder of one colour. */
const PlainFolder = ({
	className,
	color,
	isOpen,
	size,
}: {
	color: string;
	isOpen: boolean;
	size: string;
	className?: string;
}) => (
	<svg
		aria-hidden
		className={[styles.icon, className].filter(Boolean).join(' ')}
		data-file-icon={isOpen ? 'plain-open' : 'plain'}
		data-size={size}
		fill={color}
		stroke={color}
		strokeLinejoin='round'
		strokeWidth='1.8'
		viewBox='0 0 24 24'
	>
		{isOpen ? (
			<>
				<path d='M3 19.5V5.5h6.5l2 2.5H20v3.5' opacity='0.55' />
				<path d='m3 19.5 3-8h16l-3 8z' />
			</>
		) : (
			<path d='M3 5.5h6.5l2 2.5H21v11.5H3z' />
		)}
	</svg>
);

/** A drawing of the pack in use. */
const PackIcon = ({
	className,
	isFolder,
	isOpen,
	path,
	size,
}: {
	isFolder: boolean;
	isOpen: boolean;
	path: string;
	size: string;
	className?: string;
}) => {
	const used = useAtomValue(packAtom);
	const isLight = useTheme().resolvedTheme === 'light';
	const mine = isFolder ? folderIconOf(path, isOpen) : fileIconOf(path);
	const given = used && !isOurs(mine) ? used : undefined;
	const icon = given
		? packIconOf(given.pack, { isFolder, isLight, isOpen, path })
		: mine;

	// its room is kept while the pack is read, once
	if (used === null)
		return (
			<span
				className={[styles.icon, className].filter(Boolean).join(' ')}
				data-size={size}
			/>
		);

	return (
		<img
			alt=''
			className={[styles.icon, className].filter(Boolean).join(' ')}
			data-file-icon={icon}
			data-pack={given?.id ?? 'symbols'}
			data-size={size}
			draggable={false}
			src={
				given
					? packSource(given.id, given.pack, icon, isLight)
					: `/file-icons/${icon}.svg`
			}
		/>
	);
};

/**
 * The icon of a file or a folder, in the colour of what it holds, or as the person chose
 * in the settings of the explorer. It says nothing to a reader: the name beside it does.
 *
 * @param props - file icon props
 *
 * @returns file icon
 */
export const FileIcon = ({
	className,
	fallback = 'file',
	isFolder = false,
	isOpen = false,
	isOptional = false,
	path,
	size = 'sm',
}: FileIconProps) => {
	const icons = useAtomValue(iconsAtom);
	const folders = useAtomValue(foldersAtom);
	const look = isFolder && folders !== 'pack' ? folders : icons;

	if (look === 'none' && isOptional) return null;
	if (look === 'plain' || look === 'color')
		return (
			<PlainFolder
				className={className}
				color={look === 'color' ? folderToneOf(path) : PLAIN_FOLDER}
				isOpen={isOpen}
				size={size}
			/>
		);
	if (look === 'none' || look === 'line' || look === 'outline')
		return (
			<Icon
				className={className}
				name={isFolder ? (isOpen ? 'folder-open' : 'folder') : fallback}
				size={size}
			/>
		);

	return (
		<PackIcon
			className={className}
			isFolder={isFolder}
			isOpen={isOpen}
			path={path}
			size={size}
		/>
	);
};
