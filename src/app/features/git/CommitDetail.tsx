import {
	Avatar,
	Button,
	CopyButton,
	Spinner,
	useLocale,
	VirtualList,
} from '#libs/ui-core';
import { useSetAtom } from 'jotai';
import { type CSSProperties, useEffect, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ipc } from '../../ipc/ipc.ts';
import { FileIcon } from '../file-icon/FileIcon.tsx';
import { isFolder } from './changes/change-tree.model.ts';
import { ChangeFolderRow } from './changes/ChangeFolderRow.tsx';
import { useChangeRows } from './changes/changes-view.hook.ts';
import { TreeToggle } from './changes/TreeToggle.tsx';
import {
	type ChangedFile,
	fileFolder,
	fileName,
	type GraphCommit,
	stateLetter,
	stateTone,
} from './git.model.ts';
import { showDiffAtom } from './git.store.ts';
import styles from './HistoryView.module.css';

const NONE: ChangedFile[] = [];

export interface CommitDetailProps {
	commit: GraphCommit;
	/** The folder of the repository. */
	dir: string;
	/** Goes to another commit, by its hash. */
	onChoose: (hash: string) => void;
	onClose: () => void;
	/** Opens what can be done with it, under an element. */
	onMenu: (at: Element) => void;
}

/**
 * What a commit says and did: its whole message, who made it and when, the commits
 * it comes from, and its files, each with its changes.
 *
 * @param props - commit detail props
 *
 * @returns commit detail
 */
export const CommitDetail = ({
	commit,
	dir,
	onChoose,
	onClose,
	onMenu,
}: CommitDetailProps) => {
	const texts = useAppTexts().git;
	const { locale } = useLocale();
	const showDiff = useSetAtom(showDiffAtom);
	const [files, setFiles] = useState<ChangedFile[] | null>(null);
	const { isTree, rows, toggle } = useChangeRows('commit', files ?? NONE);
	const [message, setMessage] = useState(commit.subject);
	const { author, date, hash, parents } = commit;
	const short = hash.slice(0, 7);
	const [subject, ...body] = message.split('\n');

	useEffect(() => {
		let isCurrent = true;

		void (async () => {
			const [changed, whole] = await Promise.all([
				ipc()
					.git.commitFiles(dir, hash)
					.catch(() => []),
				ipc()
					.git.message(dir, hash)
					.catch(() => ''),
			]);

			if (!isCurrent) return;

			setFiles(changed);
			if (whole) setMessage(whole);
		})();

		return () => {
			isCurrent = false;
		};
	}, [dir, hash]);

	return (
		<aside aria-label={texts.commitOf(short)} className={styles.detail}>
			<header className={styles.detailHead}>
				<span className={styles.hash}>{short}</span>
				<CopyButton
					labels={{ copy: texts.copyHash }}
					size='sm'
					value={hash}
					variant='ghost'
				/>
				<span className={styles.push} />
				<Button
					icon='more'
					iconOnly
					onClick={(event) => onMenu(event.currentTarget)}
					size='sm'
					variant='ghost'
				>
					{texts.commitActions}
				</Button>
				<Button
					icon='close'
					iconOnly
					onClick={onClose}
					size='sm'
					variant='ghost'
				>
					{texts.closeCommit}
				</Button>
			</header>
			<h3 className={styles.detailTitle}>{subject}</h3>
			{body.join('\n').trim() && (
				<p className={styles.body}>{body.join('\n').trim()}</p>
			)}
			<div className={styles.who}>
				<Avatar aria-hidden name={author} size='sm' />
				<p>
					<strong>{author}</strong>
					<span>
						{new Date(date).toLocaleString(locale, {
							dateStyle: 'long',
							timeStyle: 'short',
						})}
					</span>
				</p>
			</div>
			{parents.length > 0 && (
				<p className={styles.by}>
					{texts.comesFrom}
					{parents.map((parent) => (
						<button
							className={styles.parent}
							key={parent}
							onClick={() => onChoose(parent)}
							type='button'
						>
							{parent.slice(0, 7)}
						</button>
					))}
				</p>
			)}
			{!files && <Spinner label={texts.loading} size='sm' />}
			{files?.length === 0 && (
				<p className={styles.by}>{texts.noFiles}</p>
			)}
			{files && files.length > 0 && (
				<div className={styles.filesHead}>
					<h4 className={styles.count}>
						{texts.changedFiles(files.length)}
					</h4>
					<TreeToggle />
				</div>
			)}
			{files && files.length > 0 && (
				<VirtualList
					aria-label={texts.filesOf(short)}
					arrows
					className={styles.files}
					itemKey={(item) =>
						isFolder(item) ? `//${item.path}` : item.file.path
					}
					items={rows}
					renderRow={(item, row) => {
						if (isFolder(item))
							return (
								<ChangeFolderRow
									folder={item}
									onToggle={toggle}
									row={row}
								/>
							);

						const { path, state } = item.file;

						return (
							<li
								{...row}
								data-in-tree={isTree || undefined}
								style={
									{ '--depth': item.depth } as CSSProperties
								}
							>
								<button
									className={styles.file}
									onClick={() =>
										showDiff({ dir, path, source: hash })
									}
									title={`${path}: ${texts.states[state]}`}
									type='button'
								>
									<span
										className={styles.letter}
										data-tone={stateTone(state)}
									>
										{stateLetter(state)}
									</span>
									<FileIcon path={path} />
									<span className={styles.fileName}>
										{fileName(path)}
									</span>
									<span className={styles.fileFolder}>
										{!isTree && fileFolder(path)}
									</span>
								</button>
							</li>
						);
					}}
				/>
			)}
		</aside>
	);
};
