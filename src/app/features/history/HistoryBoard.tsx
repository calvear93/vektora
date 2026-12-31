import { errorWords } from '../../ipc/error-words.ts';
import {
	Badge,
	Board,
	Button,
	EmptyState,
	Icon,
	SegmentedControl,
	toast,
	useDialogs,
	useLocale,
} from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { type KeyboardEvent, useEffect, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type FileVersion, type KeptFile } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { configOf } from '../../store/config.store.ts';
import { BoardGroup, BoardItem, chooseByKey } from '../board/BoardList.tsx';
import { boardAtom } from '../board/boards.store.ts';
import { FileIcon } from '../file-icon/FileIcon.tsx';
import { agoOf, fileFolder, fileName } from '../git/git.model.ts';
import { diffLookAtom, diffModeAtom } from '../git/review/review.store.ts';
import { DiffView } from '../viewers/diff/DiffView.tsx';
import { openDocumentAtom } from '../workspace/workspace.store.ts';
import { historyPlaceAtom } from './history.store.ts';
import { textNow } from './local-versions.ts';
import { VERSION_ICONS } from './timeline.model.ts';
import styles from './HistoryBoard.module.css';

const reasonOf = errorWords;

/** A path under a folder, from it. */
const under = (dir: string, path: string) =>
	path.toLowerCase().startsWith(`${dir.toLowerCase()}/`)
		? path.slice(dir.length + 1)
		: path;

/** The last version that says something else than the file: the one that is looked for. */
const lastOther = async (path: string, versions: readonly FileVersion[]) => {
	const [last, other] = versions;

	if (!last || !other) return last?.id;

	try {
		const [then, now] = await Promise.all([
			ipc().history.text(path, last.id),
			textNow(path),
		]);

		return then === now ? other.id : last.id;
	} catch {
		return last.id;
	}
};

/** What a version is compared with. */
type Against = 'before' | 'now';

/** Both sides of a comparison, and what they were read for. */
interface Sides {
	key: string;
	modified: string;
	original: string;
	error?: string;
}

/**
 * The versions the app keeps of the files by itself: those of a file, each compared with
 * how it is now or with the one before, to put it back; or every file that has some.
 *
 * @returns history board
 */
export const HistoryBoard = () => {
	const { fileHistory: texts, git } = useAppTexts();
	const { locale } = useLocale();
	const dialogs = useDialogs();
	const [board, setBoard] = useAtom(boardAtom);
	const [{ dir, path }, setPlace] = useAtom(historyPlaceAtom);
	const [files, setFiles] = useState<KeptFile[] | null>(null);
	const [versions, setVersions] = useState<FileVersion[] | null>(null);
	const [chosenId, setChosenId] = useState<string>();
	const [against, setAgainst] = useState<Against>('now');
	const [sides, setSides] = useState<Sides | null>(null);
	const [round, setRound] = useState(0);
	const [mode, setMode] = useAtom(diffModeAtom);
	const { hasFolds } = useAtomValue(diffLookAtom);
	const config = useAtomValue(configOf('history', 'terminal'));
	const openDocument = useSetAtom(openDocumentAtom);
	const isOpen = board === 'history';
	const chosenAt = Math.max(
		versions?.findIndex(({ id }) => id === chosenId) ?? 0,
		0,
	);
	const chosen = versions?.[chosenAt];
	const before = versions?.[chosenAt + 1];
	const key = chosen ? `${path}:${chosen.id}:${against}:${round}` : '';

	useEffect(() => {
		if (!isOpen) return;

		let isCurrent = true;
		const read = path
			? ipc()
					.history.versions(path)
					.then(async (found) => {
						const first = await lastOther(path, found);

						if (!isCurrent) return;

						setVersions(found);
						setChosenId((id) =>
							found.some((version) => version.id === id)
								? id
								: first,
						);
					})
			: ipc()
					.history.files(dir)
					.then((found) => {
						if (isCurrent) setFiles(found);
					});

		read.catch((error: unknown) =>
			toast(reasonOf(error), { tone: 'danger' }),
		);

		return () => {
			isCurrent = false;
		};
	}, [dir, isOpen, path, round]);

	useEffect(() => {
		if (!isOpen || !path || !chosen) return;

		let isCurrent = true;
		const text = (id?: string) =>
			id === undefined ? '' : ipc().history.text(path, id);

		void (async () => {
			try {
				const [original, modified] = await Promise.all(
					against === 'now'
						? [text(chosen.id), textNow(path)]
						: [text(before?.id), text(chosen.id)],
				);

				if (isCurrent) setSides({ key, modified, original });
			} catch (error) {
				if (isCurrent)
					setSides({
						error: reasonOf(error),
						key,
						modified: '',
						original: '',
					});
			}
		})();

		return () => {
			isCurrent = false;
		};
		// what is compared is told by its key
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [isOpen, key]);

	if (!isOpen) return null;

	const when = new Intl.DateTimeFormat(locale, {
		dateStyle: 'medium',
		timeStyle: 'medium',
	});
	const day = new Intl.DateTimeFormat(locale, { dateStyle: 'full' });
	const ago = (at: number) => agoOf(new Date(at).toISOString(), locale);
	const go = (next?: string) => {
		setVersions(null);
		setChosenId(undefined);
		setSides(null);
		setPlace({ dir, path: next });
	};
	const attempt = async (run: () => Promise<void>, done: string) => {
		try {
			await run();
			toast(done, { tone: 'success' });
		} catch (error) {
			toast(reasonOf(error), { tone: 'danger' });
		}

		setRound((count) => count + 1);
	};
	const clear = async () => {
		const isSure = await dialogs.confirm({
			confirmLabel: texts.clear,
			message: path ? texts.clearFileMessage : texts.clearMessage,
			icon: 'trash',
			title: path ? texts.clearFile(fileName(path)) : texts.clearTitle,
			tone: 'danger',
		});

		if (!isSure) return;

		await attempt(() => ipc().history.clear(path), texts.cleared);
		if (path) go();
	};

	const byDay = Map.groupBy(versions ?? [], ({ at }) =>
		day.format(new Date(at)),
	);
	const isSame =
		sides?.key === key && !sides.error && sides.original === sides.modified;

	return (
		<Board
			foot={
				chosen &&
				path && (
					<>
						<Button
							icon='external-link'
							onClick={() => {
								openDocument({ path });
								setBoard(null);
							}}
							size='sm'
							variant='ghost'
						>
							{texts.open}
						</Button>
						<Button
							icon='copy'
							onClick={() =>
								void attempt(async () => {
									await navigator.clipboard.writeText(
										await ipc().history.text(
											path,
											chosen.id,
										),
									);
								}, texts.copied)
							}
							size='sm'
							variant='outlined'
						>
							{texts.copy}
						</Button>
						<Button
							disabled={against === 'now' && isSame}
							icon='history'
							onClick={() =>
								void attempt(
									() =>
										ipc().history.restore(path, chosen.id),
									texts.restored(fileName(path)),
								)
							}
							size='sm'
						>
							{texts.restore}
						</Button>
					</>
				)
			}
			icon='file-clock'
			onOpenChange={() => setBoard(null)}
			open
			side={
				path ? (
					<div
						onKeyDown={(event: KeyboardEvent) =>
							chooseByKey(
								event,
								versions?.length ?? 0,
								chosenAt,
								(at) => setChosenId(versions?.[at]?.id),
							)
						}
						role='presentation'
					>
						<Button
							className={styles.back}
							icon='arrow-left'
							onClick={() => go()}
							size='sm'
							variant='ghost'
						>
							{texts.all}
						</Button>
						{[...byDay].map(([name, some]) => (
							<BoardGroup key={name} label={name}>
								{some.map((version) => (
									<BoardItem
										detail={
											<time
												dateTime={new Date(
													version.at,
												).toISOString()}
												title={when.format(
													new Date(version.at),
												)}
											>
												{ago(version.at)}
											</time>
										}
										isChosen={version.id === chosen?.id}
										key={version.id}
										leading={
											<Icon
												name={
													VERSION_ICONS[
														version.reason
													]
												}
												size='sm'
											/>
										}
										onClick={() => setChosenId(version.id)}
										title={texts.reasons[version.reason]}
									/>
								))}
							</BoardGroup>
						))}
					</div>
				) : files && files.length > 0 ? (
					<BoardGroup>
						{files.map((file) => (
							<BoardItem
								detail={`${ago(file.last.at)}, ${texts.versions(file.versions)}`}
								isChosen={false}
								key={file.path}
								leading={<FileIcon path={file.path} />}
								onClick={() => go(file.path)}
								title={
									<span
										className={styles.path}
										title={file.path}
									>
										{fileName(file.path)}{' '}
										<small>
											{fileFolder(under(dir, file.path))}
										</small>
									</span>
								}
								trailing={
									!file.exists && <Badge>{texts.gone}</Badge>
								}
							/>
						))}
					</BoardGroup>
				) : undefined
			}
			sideLabel={path ? texts.versionsOf(fileName(path)) : texts.files}
			size='xl'
			title={texts.title}
			tools={
				<>
					{path && chosen && (
						<>
							<SegmentedControl
								aria-label={texts.against}
								onValueChange={setAgainst}
								options={[
									{ label: texts.withNow, value: 'now' },
									{
										label: texts.withBefore,
										value: 'before',
									},
								]}
								size='sm'
								value={against}
							/>
							<SegmentedControl
								aria-label={git.diffMode}
								onValueChange={setMode}
								options={[
									{
										icon: 'columns',
										label: git.diffSplit,
										value: 'split',
									},
									{
										icon: 'list',
										label: git.diffUnified,
										value: 'unified',
									},
								]}
								size='sm'
								value={mode}
							/>
						</>
					)}
					{((path && chosen) || Boolean(files?.length)) && (
						<Button
							icon='trash'
							iconOnly
							onClick={() => void clear()}
							size='sm'
							variant='ghost'
						>
							{path
								? texts.clearFile(fileName(path))
								: texts.clearTitle}
						</Button>
					)}
				</>
			}
		>
			{path ? (
				<div className={styles.file}>
					<header className={styles.head}>
						<FileIcon path={path} />
						<strong>{fileName(path)}</strong>
						<span>{fileFolder(under(dir, path))}</span>
					</header>
					{versions?.length === 0 ? (
						<EmptyState icon='file-clock' title={texts.noVersions}>
							{config?.history.enabled ? texts.hint : texts.off}
						</EmptyState>
					) : sides?.error ? (
						<EmptyState icon='alert-circle' title={sides.error} />
					) : isSame ? (
						<EmptyState icon='check' title={texts.same}>
							{against === 'now'
								? texts.sameAsNow
								: texts.sameAsBefore}
						</EmptyState>
					) : (
						sides && (
							<div className={styles.diff}>
								<DiffView
									hasFolds={hasFolds}
									labels={{
										diff: git.diffOf(path),
										folded: git.review.folded,
										map: git.review.map,
										after:
											against === 'now'
												? texts.now
												: texts.thisOne,
										before:
											against === 'now'
												? texts.thisOne
												: texts.theOneBefore,
									}}
									mode={mode}
									modified={sides.modified}
									original={sides.original}
									path={path}
								/>
							</div>
						)
					)}
				</div>
			) : (
				files && (
					<EmptyState
						className={styles.empty}
						icon='file-clock'
						title={files.length > 0 ? texts.choose : texts.none}
					>
						{config?.history.enabled ? texts.hint : texts.off}
					</EmptyState>
				)
			)}
		</Board>
	);
};
