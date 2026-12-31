import {
	Button,
	Icon,
	Spinner,
	useLocale,
	VirtualList,
	type VirtualListHandle,
	type VirtualRowProps,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import {
	type CSSProperties,
	useEffect,
	useEffectEvent,
	useMemo,
	useRef,
	useState,
} from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { localSidesOf } from '../../history/timeline.model.ts';
import { FileIcon } from '../../file-icon/FileIcon.tsx';
import { MoreRow } from '../../lists/MoreRow.tsx';
import { useParts } from '../../lists/parts.hook.ts';
import { isFolder, treeOrder } from '../changes/change-tree.model.ts';
import { ChangeFolderRow } from '../changes/ChangeFolderRow.tsx';
import {
	changesTreeAtom,
	useChangeRows,
} from '../changes/changes-view.hook.ts';
import { TreeToggle } from '../changes/TreeToggle.tsx';
import {
	agoOf,
	type FileCommit,
	fileFolder,
	fileName,
	stateLetter,
	stateTone,
} from '../git.model.ts';
import {
	gitTurnAtom,
	gitViewAtom,
	showDiffAtom,
	type ShownDiff,
	shownDiffAtom,
} from '../git.store.ts';
import { fileKey, type ReviewFile, reviewFiles } from './review.model.ts';
import styles from './DiffPane.module.css';

/** How many commits of a file are listed at first, and how many more each time. */
const COMMITS = 50;

const NO_FILES: ReviewFile[] = [];

/**
 * The files that can be gone through with the one on show: those of the repository, of
 * its commit, or of what was put aside.
 *
 * @param shown - the change on show
 *
 * @returns the files, in order; nothing while they are read
 */
export const useReviewFiles = (shown: ShownDiff | null) => {
	const status = useAtomValue(gitViewAtom)?.status;
	const [read, setRead] = useState<{ files: ReviewFile[]; of: string }>();
	const isOfFolder =
		!shown || shown.source === 'staged' || shown.source === 'unstaged';
	// a version the app kept is of one file
	const isLocal = localSidesOf(shown?.source ?? '') !== null;
	const of = isOfFolder || isLocal ? '' : `${shown.dir}|${shown.source}`;
	const { dir = '', historyOf, source = '', stash } = shown ?? {};
	const index = stash?.index;

	useEffect(() => {
		if (!of || historyOf) return;

		let isCurrent = true;

		void (
			index === undefined
				? ipc().git.commitFiles(dir, source)
				: ipc()
						.git.stashFiles(dir, index)
						.then(([, files]) => files)
		)
			.catch(() => [])
			.then((files) => {
				if (isCurrent)
					setRead({
						of,
						files: files.map((file) => ({
							path: file.path,
							source: file.source ?? source,
							state: file.state,
						})),
					});
			});

		return () => {
			isCurrent = false;
		};
	}, [dir, historyOf, index, of, source]);

	const isTree = useAtomValue(changesTreeAtom);

	return useMemo(() => {
		const files = isOfFolder
			? status
				? reviewFiles(status)
				: NO_FILES
			: of && read?.of === of
				? read.files
				: NO_FILES;

		if (!isTree) return files;

		// the keys go through them as the tree shows them, one section and then the other
		return [...Map.groupBy(files, (file) => file.source).values()].flatMap(
			treeOrder,
		);
	}, [isOfFolder, isTree, of, read, status]);
};

interface FileRowProps {
	/** How deep it is in the tree. */
	depth: number;
	file: ReviewFile;
	/** Whether its folder is told beside its name. */
	hasFolder: boolean;
	isCurrent: boolean;
	isSeen: boolean;
	/** Its place in the list. */
	row: VirtualRowProps;
	counts?: { added: number; removed: number };
	onOpen: () => void;
	onToggleSeen: () => void;
}

const FileRow = ({
	counts,
	depth,
	file: { path, state },
	hasFolder,
	isCurrent,
	isSeen,
	onOpen,
	onToggleSeen,
	row,
}: FileRowProps) => {
	const texts = useAppTexts().git;
	const name = fileName(path);

	return (
		<li
			{...row}
			className={styles.file}
			data-in-tree={!hasFolder || undefined}
			data-seen={isSeen || undefined}
			style={{ '--depth': depth } as CSSProperties}
		>
			<button
				aria-current={isCurrent || undefined}
				className={styles.fileOpen}
				onClick={onOpen}
				title={`${path}: ${texts.states[state]}`}
				type='button'
			>
				<span className={styles.letter} data-tone={stateTone(state)}>
					{stateLetter(state)}
				</span>
				<FileIcon path={path} />
				<span className={styles.fileName}>{name}</span>
				<span className={styles.fileFolder}>
					{hasFolder && fileFolder(path)}
				</span>
				{counts && (
					<span
						aria-label={texts.review.counts(
							counts.added,
							counts.removed,
						)}
						className={styles.counts}
					>
						{counts.added > 0 && <ins>+{counts.added}</ins>}
						{counts.removed > 0 && <del>−{counts.removed}</del>}
					</span>
				)}
			</button>
			<button
				aria-label={`${texts.review.seen}: ${name}`}
				title={texts.review.seen}
				aria-pressed={isSeen}
				className={styles.seen}
				onClick={onToggleSeen}
				type='button'
			>
				<Icon name='check' size='sm' />
			</button>
		</li>
	);
};

interface SectionProps extends Omit<ReviewFilesProps, 'files'> {
	files: readonly ReviewFile[];
	/** Whether it is the first one: how they are all listed is changed in it. */
	isFirst: boolean;
	name: string;
}

/** The files that are changed in the same place, and how many of them were seen. */
const Section = ({
	counts,
	files,
	isFirst,
	isSeen,
	name,
	onToggleSeen,
	shown,
}: SectionProps) => {
	const texts = useAppTexts().git;
	const show = useSetAtom(shownDiffAtom);
	const list = useRef<VirtualListHandle>(null);
	const current = fileKey(shown);
	const { isTree, rows, toggle } = useChangeRows(
		`${shown.dir}|${files[0]?.source}|review`,
		files,
	);
	const see = useEffectEvent(() =>
		list.current?.reveal(
			rows.findIndex(
				(row) => !isFolder(row) && fileKey(row.file) === current,
			),
		),
	);

	// the keys go from a file to the next: the one on show is seen here too
	useEffect(() => see(), [current]);

	return (
		<section aria-label={name}>
			<h3 className={styles.heading}>
				<span>{name}</span>
				<span className={styles.progress}>
					{texts.review.filesSeen(
						files.filter(isSeen).length,
						files.length,
					)}
				</span>
				{isFirst && <TreeToggle />}
			</h3>
			<VirtualList
				arrows
				className={styles.list}
				handle={list}
				itemKey={(item) =>
					isFolder(item) ? `//${item.path}` : fileKey(item.file)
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

					const { depth, file } = item;

					return (
						<FileRow
							counts={counts.get(fileKey(file))}
							depth={depth}
							file={file}
							hasFolder={!isTree}
							isCurrent={fileKey(file) === current}
							isSeen={isSeen(file)}
							onOpen={() =>
								show({
									dir: shown.dir,
									originalPath: file.originalPath,
									path: file.path,
									source: file.source,
									stash: shown.stash,
								})
							}
							onToggleSeen={() => onToggleSeen(file)}
							row={row}
						/>
					);
				}}
			/>
		</section>
	);
};

export interface ReviewFilesProps {
	counts: ReadonlyMap<string, { added: number; removed: number }>;
	files: readonly ReviewFile[];
	/** The change on show. */
	shown: ShownDiff;
	/** Whether the person said they saw a file, and it is still the same. */
	isSeen: (file: ReviewFile) => boolean;
	onToggleSeen: (file: ReviewFile) => void;
}

/**
 * The files of what is reviewed, each with what it gained and lost and whether the
 * person said they saw it.
 *
 * @param props - review files props
 *
 * @returns review files
 */
export const ReviewFiles = ({ files, shown, ...props }: ReviewFilesProps) => {
	const texts = useAppTexts().git;
	const sections = [
		{ name: texts.changes, source: 'unstaged' },
		{ name: texts.staged, source: 'staged' },
	]
		.map(({ name, source }) => ({
			files: files.filter((file) => file.source === source),
			name,
		}))
		.concat([
			{
				files: files.filter(
					({ source }) =>
						source !== 'staged' && source !== 'unstaged',
				),
				name:
					shown.stash?.message ??
					texts.commitOf(shown.source.slice(0, 7)),
			},
		])
		.filter((section) => section.files.length > 0);

	return (
		<div className={styles.files}>
			{sections.map((section, index) => (
				<Section
					{...props}
					{...section}
					isFirst={index === 0}
					key={section.name}
					shown={shown}
				/>
			))}
		</div>
	);
};

/**
 * The commits that changed a file, to look at what each did to it.
 *
 * @param props - file history props
 * @param props.shown - the change on show, of the file
 *
 * @returns file history
 */
export const FileHistory = ({ shown }: { shown: ShownDiff }) => {
	const texts = useAppTexts().git;
	const { locale } = useLocale();
	const show = useSetAtom(showDiffAtom);
	const { dir, historyOf: path = shown.path } = shown;
	const { error, hasMore, isLoading, isRead, items, more } = useParts({
		of: `${dir}|${path}`,
		size: COMMITS,
		turn: String(useAtomValue(gitTurnAtom)),
		idOf: ({ hash }: FileCommit) => hash,
		read: (limit, skip) => ipc().git.fileLog(dir, path, limit, skip),
	});

	return (
		<section aria-label={texts.review.fileHistory} className={styles.files}>
			<h3 className={styles.heading}>
				<span>{texts.review.fileHistory}</span>
				<Button
					icon='close'
					iconOnly
					onClick={() => show({ dir, path, source: 'unstaged' })}
					size='sm'
					variant='ghost'
				>
					{texts.review.files}
				</Button>
			</h3>
			{!isRead && <Spinner label={texts.loading} size='sm' />}
			{isRead && items.length === 0 && (
				<p className={styles.none}>{error ?? texts.noCommits}</p>
			)}
			<ul className={styles.list}>
				{items.map((commit) => (
					<li key={commit.hash}>
						<button
							aria-current={
								commit.hash === shown.source || undefined
							}
							className={styles.commit}
							onClick={() =>
								show({
									dir,
									historyOf: path,
									originalPath: commit.originalPath,
									path: commit.path,
									source: commit.hash,
								})
							}
							type='button'
						>
							<span className={styles.subject}>
								{commit.subject}
							</span>
							<span className={styles.by}>
								{commit.author}, {agoOf(commit.date, locale)}
							</span>
						</button>
					</li>
				))}
			</ul>
			{hasMore && (
				<MoreRow
					count={items.length}
					isLoading={isLoading}
					onMore={more}
				/>
			)}
		</section>
	);
};
