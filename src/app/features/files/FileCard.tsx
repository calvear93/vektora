import {
	formatDateTime,
	formatNumber,
	formatRelative,
	useLocale,
} from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { type SyntheticEvent } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type FileEntry } from '../../ipc/ipc.model.ts';
import { FileIcon } from '../file-icon/FileIcon.tsx';
import { workspaceAtom } from '../workspace/workspace.store.ts';
import {
	type FileMark,
	nativePath,
	parentOf,
	tidyPath,
} from './files.model.ts';
import styles from './FileCard.module.css';

const UNITS = ['B', 'KB', 'MB', 'GB'] as const;

/**
 * A size as a person reads it, with its unit.
 *
 * @param bytes - the size in bytes
 * @param locale - the locale of its number
 *
 * @returns «12.4 KB»
 */
export const sizeText = (bytes: number, locale: string) => {
	let at = 0;

	while (at < UNITS.length - 1 && bytes >= 1024 ** (at + 1)) at++;

	return `${formatNumber(Math.round((bytes / 1024 ** at) * 10) / 10, locale)} ${UNITS[at]}`;
};

/**
 * When a file was last written: how long ago, and the date when that does not say it.
 *
 * @param modified - when, in milliseconds since 1970
 * @param locale - the locale
 * @param now - the moment to compare with
 *
 * @returns «5 min. ago · 26 Dec 2026, 15:20», or the date alone for an old one
 */
export const changedText = (
	modified: number,
	locale: string,
	now = Date.now(),
) => {
	const ago = formatRelative(modified, now, locale);
	const date = formatDateTime(modified, locale);

	return ago === date ? date : `${ago} · ${date}`;
};

const stop = (event: SyntheticEvent) => event.stopPropagation();

/**
 * What is known of a file or a folder of the tree, on a card beside it: what git says
 * of it, when it was last written, how large it is, whether it is open and has
 * changes that are not saved, and the folder it is in. Its content is read when the
 * card opens, not while the tree is drawn.
 *
 * @returns the card of a file
 */
export const FileCard = ({ entry, mark, root }: FileCardProps) => {
	const texts = useAppTexts().files;
	const { locale } = useLocale();
	const path = tidyPath(entry.path).toLowerCase();
	const pane = useAtomValue(workspaceAtom)
		.tabs.flatMap(({ panes }) => panes)
		.find(
			({ document }) =>
				document && tidyPath(document.path).toLowerCase() === path,
		);
	const isFolder = entry.kind === 'dir';
	const folder = parentOf(tidyPath(entry.path));
	const base = tidyPath(root);
	// from the root of the tree, when it is under it
	const where =
		folder.toLowerCase() === base.toLowerCase()
			? ''
			: folder.toLowerCase().startsWith(`${base.toLowerCase()}/`)
				? folder.slice(base.length + 1)
				: nativePath(folder);

	return (
		// it is drawn inside its row: what is done on it is not done to the file
		// eslint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events
		<div
			className={styles.card}
			data-file-card
			onClick={stop}
			onContextMenu={stop}
			onDoubleClick={stop}
			onPointerDown={stop}
		>
			<p className={styles.title}>
				<FileIcon
					fallback={isFolder ? 'folder' : 'file'}
					isFolder={isFolder}
					path={entry.path}
					size='sm'
				/>
				<strong>{entry.name}</strong>
			</p>
			{pane && (
				<p
					className={styles.open}
					data-dirty={pane.isDirty || undefined}
				>
					{pane.isDirty ? texts.card.unsaved : texts.card.open}
				</p>
			)}
			<dl className={styles.facts}>
				{mark && (
					<div>
						<dt>{texts.card.git}</dt>
						<dd className={styles.mark} data-mark={mark}>
							{isFolder ? texts.card.inside : texts.marks[mark]}
						</dd>
					</div>
				)}
				{Boolean(entry.modified) && (
					<div>
						<dt>{texts.card.changed}</dt>
						<dd>{changedText(entry.modified!, locale)}</dd>
					</div>
				)}
				{!isFolder && (
					<div>
						<dt>{texts.card.size}</dt>
						<dd>{sizeText(entry.size, locale)}</dd>
					</div>
				)}
				{where && (
					<div>
						<dt>{texts.card.folder}</dt>
						<dd className={styles.where}>{where}</dd>
					</div>
				)}
			</dl>
		</div>
	);
};

export interface FileCardProps {
	entry: FileEntry;
	/** The folder its tree starts at. */
	root: string;
	/** What git says of it. */
	mark?: FileMark;
}
