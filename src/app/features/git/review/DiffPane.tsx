import {
	Alert,
	Badge,
	Button,
	EmptyState,
	SegmentedControl,
	Spinner,
	Textarea,
	Tooltip,
	useLocale,
} from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import {
	type KeyboardEvent,
	type ReactNode,
	useEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { configOf, updateConfigAtom } from '../../../store/config.store.ts';
import { countLines, type Diff } from '../../diff-engine/diff.model.ts';
import { cutLines } from '../../diff-engine/lines.model.ts';
import { keepEnds } from '../../diff-engine/take.model.ts';
import { diffText } from '../../diff-engine/diff.model.ts';
import { onDemand } from '../../system/on-demand.tsx';
import { rowsIn } from '../../viewers/diff/diff-layout.model.ts';
import { type ChosenLines } from '../../viewers/diff/diff.view.ts';
import { type DiffHandle } from '../../viewers/diff/DiffViewer.tsx';
import { shownInBarsAtom } from '../../../layout/layout.store.ts';
import { localSidesOf } from '../../history/timeline.model.ts';
import { MENU_ICONS } from '../../menus/menu-icons.ts';
import { type MenuItem } from '../../menus/menu.model.ts';
import { openDocumentAtom } from '../../workspace/workspace.store.ts';
import { joinPath } from '../../files/files.model.ts';
import { useAuthorWords } from '../../viewers/git/author-words.hook.ts';
import { AuthorDetail } from '../AuthorDetail.tsx';
import { useBlame } from '../blame.hook.ts';
import { fileFolder, fileName } from '../git.model.ts';
import { type ShownDiff, showDiffAtom, shownDiffAtom } from '../git.store.ts';
import { BarTools } from '../../viewers/shell/BarTools.tsx';
import { ViewerShell } from '../../viewers/shell/ViewerShell.tsx';
import { ToolButton } from '../ToolButton.tsx';
import { useGitCounts } from './counts.hook.ts';
import { usePartActions } from './part-actions.hook.ts';
import {
	fileAt,
	fileKey,
	noteLines,
	type ReviewFile,
	type ReviewNote,
	wholeBlock,
} from './review.model.ts';
import {
	diffLookAtom,
	diffModeAtom,
	reviewNotesAtom,
	seenFilesAtom,
	writtenPartsAtom,
	draftsAtom,
} from './review.store.ts';
import { FileHistory, ReviewFiles, useReviewFiles } from './ReviewFiles.tsx';
import { ReviewNotes } from './ReviewNotes.tsx';
import { useReadyDiff, useVersions } from './versions.hook.ts';
import styles from './DiffPane.module.css';

// the editor is a chunk of its own: nothing of it loads before a change is looked at
const DiffViewer = onDemand(
	async () => (await import('../../viewers/diff/DiffViewer.tsx')).DiffViewer,
);

const SPACES_ICONS = {
	all: MENU_ICONS.spacesAll,
	none: MENU_ICONS.spacesNone,
	trailing: MENU_ICONS.spacesEnds,
} as const;

/** Gives a box the keyboard when it shows up: it was asked for. */
const takeFocus = (element: HTMLTextAreaElement | null) => element?.focus();

interface ChosenBarProps {
	/** What can be done with the lines; none when nothing among them changed. */
	actions: ReactNode;
	onNote: (text: string) => void;
}

/**
 * What can be done with the lines that were chosen: to take or leave them, and to write
 * something about them.
 *
 * @param props - chosen bar props
 *
 * @returns chosen bar
 */
const ChosenBar = ({ actions, onNote }: ChosenBarProps) => {
	const texts = useAppTexts().git.review;
	const [text, setText] = useState<string | null>(null);

	if (text === null)
		return (
			<div className={styles.chosenBar}>
				{actions}
				<Button
					icon='message-circle'
					onClick={() => setText('')}
					size='sm'
					variant='ghost'
				>
					{texts.addNote}
				</Button>
			</div>
		);

	const save = () => {
		if (text.trim()) onNote(text.trim());
		setText(null);
	};

	return (
		<div className={styles.composer}>
			<Textarea
				aria-label={texts.noteHint}
				data-takes-files
				ref={takeFocus}
				onChange={(event) => setText(event.currentTarget.value)}
				onKeyDown={(event) => {
					if (event.key === 'Escape') {
						event.stopPropagation();
						setText(null);
					}
					if (event.key === 'Enter' && !event.shiftKey) {
						event.preventDefault();
						save();
					}
				}}
				placeholder={texts.noteHint}
				rows={2}
				value={text}
			/>
			<Button disabled={!text.trim()} onClick={save} size='sm'>
				{texts.addNote}
			</Button>
		</div>
	);
};

/** Whether a change is of the folder, and not of a commit. */
const isOfFolderOf = ({ source }: ShownDiff) =>
	source === 'unstaged' || source === 'staged';

interface ReviewProps {
	files: readonly ReviewFile[];
	shown: ShownDiff;
}

/**
 * The change of a file: what is said of it over it, and its two versions.
 *
 * @param props - review props
 *
 * @returns review
 */
const Review = ({ files, shown }: ReviewProps) => {
	const all = useAppTexts();
	const {
		git,
		git: { review: texts },
	} = all;
	const { locale } = useLocale();
	const show = useSetAtom(shownDiffAtom);
	const showIn = useSetAtom(showDiffAtom);
	const openDocument = useSetAtom(openDocumentAtom);
	const [mode, setMode] = useAtom(diffModeAtom);
	const [look, setLook] = useAtom(diffLookAtom);
	const updateConfig = useSetAtom(updateConfigAtom);
	const foldsRemoved =
		useAtomValue(configOf('editor'))?.editor.foldRemoved ?? true;
	const [notes, setNotes] = useAtom(reviewNotesAtom);
	const [seen, setSeen] = useAtom(seenFilesAtom);
	const written = useAtomValue(writtenPartsAtom);
	const counts = useGitCounts();
	const actions = usePartActions();
	const isListed = useAtomValue(shownInBarsAtom).includes('git');
	// a version the app kept is of one file: there are no others to go through
	const isLocal = localSidesOf(shown.source) !== null;
	const hasFiles = shown.historyOf
		? true
		: !isLocal && (look.hasFiles ?? !(isListed && isOfFolderOf(shown)));
	const viewer = useRef<DiffHandle>(null);
	const key = `${shown.dir}|${fileKey(shown)}`;
	const [drafts, setDrafts] = useAtom(draftsAtom);
	const { loaded, mine, newer } = useVersions(shown, drafts[key]);
	const versions = loaded?.versions;
	/** Keeps what is typed over a text; nothing for what is in the file. */
	const setDraft = (text: string | null, base = versions) =>
		setDrafts((held) => {
			const { [key]: _, ...others } = held;

			return text === null || !base
				? others
				: { ...others, [key]: { base, text } };
		});
	const [found, setFound] = useState<{ diff: Diff; of: string } | null>(null);
	// of another file, or of one that is not drawn, it says nothing of this one
	const diff =
		found?.of === key && versions && !versions.binary ? found.diff : null;
	const [current, setCurrent] = useState<{ index: number; of: string }>();
	const [isBlaming, setBlaming] = useState(false);
	const [editedNote, setEditedNote] = useState<ReviewNote | null>(null);
	const { path, source } = shown;
	const isUnstaged = source === 'unstaged';
	const isStaged = source === 'staged';
	const isOfFolder = isOfFolderOf(shown);
	const canPart = isOfFolder && versions?.whole === null;
	const isEditable =
		isUnstaged && canPart === true && versions?.modifiedId != null;
	const file = files.find((one) => fileKey(one) === fileKey(shown));
	const modified =
		versions &&
		(mine === null
			? versions.modified
			: keepEnds(mine, versions.modified, diffText));
	const parts = (diff?.blocks ?? []).flatMap(({ isQuiet }, index) =>
		isQuiet ? [] : [index],
	);
	const at = current?.of === key ? parts.indexOf(current.index) : -1;
	const total = diff ? countLines(diff) : { added: 0, removed: 0 };
	const canBlame =
		isUnstaged && versions?.originalId != null && mine === null;
	const ownNotes = useMemo(
		() =>
			notes.filter(
				(note) =>
					note.dir === shown.dir &&
					note.path === path &&
					note.id.startsWith(`${source}|`),
			),
		[notes, path, shown.dir, source],
	);
	const words = useAuthorWords();
	const blamed = useBlame({
		isOn: isBlaming && canBlame,
		path: joinPath(shown.dir, path),
		version: versions?.modifiedId ?? '',
	});
	const blame = useMemo(
		() =>
			blamed && versions
				? { parts: blamed.parts, text: versions.modified }
				: null,
		[blamed, versions],
	);
	const signOf = (one: Pick<ReviewFile, 'path' | 'source'>) => {
		const count = counts.get(fileKey(one));

		return count ? `${count.added}/${count.removed}` : '';
	};
	const isSeen = (one: Pick<ReviewFile, 'path' | 'source'>) => {
		const known = seen[`${shown.dir}|${fileKey(one)}`];

		return (
			known?.counts === signOf(one) &&
			(known.id === undefined ||
				fileKey(one) !== fileKey(shown) ||
				!versions ||
				known.id === versions.modifiedId)
		);
	};

	const toggleSeen = (one: Pick<ReviewFile, 'path' | 'source'>) => {
		const own = `${shown.dir}|${fileKey(one)}`;

		setSeen(
			isSeen(one)
				? Object.fromEntries(
						Object.entries(seen).filter(([other]) => other !== own),
					)
				: {
						...seen,
						[own]: {
							counts: signOf(one),
							id: own === key ? versions?.modifiedId : undefined,
						},
					},
		);
	};

	const goToFile = (step: number) => {
		const next = fileAt(files, shown, step);

		if (next && fileKey(next) !== fileKey(shown))
			show({
				dir: shown.dir,
				originalPath: next.originalPath,
				path: next.path,
				source: next.source,
				stash: shown.stash,
			});
	};

	/** Goes to another change; past the last one, to the next file. */
	const goToChange = (step: -1 | 1) => {
		const next =
			at === -1 ? (step === 1 ? 0 : parts.length - 1) : at + step;
		const index = parts.at(next);

		if (next < 0 || index === undefined || next >= parts.length)
			return goToFile(step);

		setCurrent({ index, of: key });
		viewer.current?.goTo(index);
	};

	const act = (
		action: 'discard' | 'stage' | 'unstage',
		chosen: ReturnType<typeof wholeBlock>,
	) => {
		if (!versions || !diff || modified === undefined) return;

		// what is drawn is a moment behind what is typed: its rows are not of this text
		const { texts: now } = cutLines(modified);

		if (
			now.length !== diff.b.texts.length ||
			now.some((line, index) => line !== diff.b.texts[index])
		)
			return;

		viewer.current?.letGo();
		void actions
			.part(action, { modified, shown, versions }, diff, chosen)
			.then((isDone) => {
				// what was typed went to the file with what was taken out of it
				if (isDone && action === 'discard') setDraft(null);
			});
	};

	const save = async () => {
		if (!versions || modified === undefined || mine === null) return true;

		const isDone = await actions.save({ modified, shown, versions });

		// what was typed since is over what was just written
		if (isDone)
			setDrafts((held) => {
				const { [key]: draft, ...others } = held;

				return draft?.text === mine ? others : held;
			});

		return isDone;
	};
	/** Stages the file, or takes it out, with what was typed here in it. */
	const moveWhole = async (action: 'stage' | 'unstage') => {
		// what is typed and not saved is not in the file yet: staged without it, the
		// commit would not have what is on the screen
		if (file && (await save())) void actions.whole(action, file);
	};

	const addNote = (lines: ChosenLines, text: string) => {
		const side = lines.side === 'a' ? diff?.a : diff?.b;

		viewer.current?.letGo();

		setNotes([
			...notes,
			{
				...lines,
				code:
					side?.texts.slice(lines.from, lines.to + 1).join('\n') ??
					'',
				dir: shown.dir,
				id: `${source}|${crypto.randomUUID()}`,
				lines: noteLines(text),
				path,
				text,
			},
		]);
	};

	const options: MenuItem[] = [
		...(isOfFolder
			? ([
					{
						id: 'open',
						disabled: versions?.modifiedId === null,
						icon: MENU_ICONS.open,
						label: git.openFile,
						onSelect: () =>
							openDocument({ path: `${shown.dir}/${path}` }),
					},
				] satisfies MenuItem[])
			: []),
		{
			id: 'history',
			icon: MENU_ICONS.history,
			label: texts.fileHistory,
			onSelect: () => showIn({ ...shown, historyOf: path }),
		},
		{ type: 'separator' },
		{
			icon: MENU_ICONS.options,
			label: texts.spacesTitle,
			type: 'submenu',
			items: (['none', 'trailing', 'all'] as const).map((spaces) => ({
				id: spaces,
				checked: look.ignoreSpaces === spaces,
				icon: SPACES_ICONS[spaces],
				label: texts.spaces[spaces],
				onSelect: () => setLook({ ...look, ignoreSpaces: spaces }),
			})),
		},
		{
			id: 'empty',
			checked: look.ignoreEmpty,
			icon: MENU_ICONS.emptyLines,
			label: texts.ignoreEmpty,
			onSelect: () =>
				setLook({ ...look, ignoreEmpty: !look.ignoreEmpty }),
		},
		{
			id: 'folds',
			checked: !look.hasFolds,
			icon: MENU_ICONS.folded,
			label: texts.showFolded,
			onSelect: () => setLook({ ...look, hasFolds: !look.hasFolds }),
		},
		{
			id: 'removed',
			checked: foldsRemoved,
			icon: MENU_ICONS.folded,
			label: texts.foldRemoved,
			onSelect: () =>
				void updateConfig((current) => ({
					...current,
					editor: {
						...current.editor,
						foldRemoved: !current.editor.foldRemoved,
					},
				})),
		},
		{
			id: 'blame',
			checked: isBlaming,
			icon: MENU_ICONS.authors,
			disabled: !canBlame,
			label: texts.blame,
			onSelect: () => setBlaming(!isBlaming),
		},
		...(isUnstaged && file
			? ([
					{ type: 'separator' },
					{
						id: 'discard',
						icon: MENU_ICONS.discard,
						label: `${git.discard} ${fileName(path)}`,
						tone: 'danger',
						onSelect: () => void actions.whole('discard', file),
					},
				] satisfies MenuItem[])
			: []),
	];
	const onKeyDown = (event: KeyboardEvent) => {
		const run = {
			F7: () => goToChange(event.shiftKey ? -1 : 1),
			PageDown: event.altKey ? () => goToFile(1) : undefined,
			PageUp: event.altKey ? () => goToFile(-1) : undefined,
			s:
				event.altKey && canPart && at !== -1 && diff
					? () =>
							act(
								isStaged ? 'unstage' : 'stage',
								wholeBlock(diff, parts[at]),
							)
					: undefined,
		}[event.key];

		if (!run) return;

		event.preventDefault();
		run();
	};

	const isEqual =
		versions &&
		versions.original === versions.modified &&
		versions.originalId === versions.modifiedId;
	const isEmpty = versions && diff && parts.length === 0 && mine === null;

	return (
		<div
			aria-label={git.diffOf(path)}
			className={styles.root}
			onKeyDownCapture={onKeyDown}
			role='group'
		>
			<ViewerShell
				actions={
					isOfFolder &&
					file && (
						<Button
							className={styles.whole}
							icon={isStaged ? 'minus' : 'plus'}
							onClick={() =>
								void moveWhole(isStaged ? 'unstage' : 'stage')
							}
							size='sm'
							variant='outlined'
						>
							{isStaged ? texts.unstageFile : texts.stageFile}
						</Button>
					)
				}
				folder={fileFolder(path)}
				hint={path}
				lead={
					!isLocal && (
						<Tooltip content={texts.files} describes={false}>
							<Button
								aria-pressed={hasFiles}
								className={styles.lead}
								icon='panel-left'
								iconOnly
								onClick={() =>
									setLook({ ...look, hasFiles: !hasFiles })
								}
								size='sm'
								variant='ghost'
							>
								{texts.files}
							</Button>
						</Tooltip>
					)
				}
				marks={
					<>
						<Badge tone={isStaged ? 'success' : 'neutral'}>
							{isStaged
								? git.staged
								: isUnstaged
									? git.changes
									: (shown.stash?.message ??
										shown.title ??
										git.commitOf(source.slice(0, 7)))}
						</Badge>
						{diff && (
							<span
								aria-label={texts.counts(
									total.added,
									total.removed,
								)}
								className={styles.counts}
								role='img'
							>
								<ins>+{total.added}</ins>
								<del>−{total.removed}</del>
							</span>
						)}
					</>
				}
				menu={options}
				menuLabel={texts.options}
				name={fileName(path)}
				path={path}
				views={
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
				}
			>
				<BarTools>
					{written.length > 0 && (
						<ToolButton
							icon='undo'
							label={texts.undo}
							onClick={() => void actions.undo()}
						/>
					)}
					<span className={styles.pager}>
						<ToolButton
							disabled={parts.length === 0}
							hint={`${texts.previousChange} (Shift+F7)`}
							icon='chevron-up'
							label={texts.previousChange}
							onClick={() => goToChange(-1)}
						/>
						<span className={styles.position}>
							{texts.position(at + 1, parts.length)}
						</span>
						<ToolButton
							hint={`${texts.nextChange} (F7)`}
							icon='chevron-down'
							label={texts.nextChange}
							onClick={() => goToChange(1)}
						/>
					</span>
				</BarTools>
				<div
					className={styles.body}
					data-has-files={hasFiles || undefined}
				>
					{hasFiles &&
						(shown.historyOf ? (
							<FileHistory shown={shown} />
						) : (
							<ReviewFiles
								counts={counts}
								files={files}
								isSeen={isSeen}
								onToggleSeen={toggleSeen}
								shown={shown}
							/>
						))}
					<div className={styles.main}>
						{newer && (
							<Alert tone='warning'>
								<span className={styles.asked}>
									{texts.changedOnDisk}
									<Button
										onClick={() => {
											setDraft(null);
										}}
										size='sm'
										variant='outlined'
									>
										{texts.readAgain}
									</Button>
									<Button
										onClick={() => setDraft(mine, newer)}
										size='sm'
										variant='ghost'
									>
										{texts.keepMine}
									</Button>
								</span>
							</Alert>
						)}
						{versions?.whole && isOfFolder && (
							<Alert tone='info'>
								{texts.whole[versions.whole]}
							</Alert>
						)}
						{versions?.binary && !isOfFolder && (
							<Alert tone='info'>{git.binary}</Alert>
						)}
						{versions?.truncated && !isOfFolder && (
							<Alert tone='info'>{git.truncated}</Alert>
						)}
						{loaded?.error && (
							<Alert tone='danger'>{loaded.error}</Alert>
						)}
						{!loaded && <Spinner label={git.loading} />}
						{isEmpty && !versions.binary && (
							<EmptyState
								action={
									fileAt(files, shown, 1) && (
										<Button
											icon='arrow-right'
											onClick={() => goToFile(1)}
											size='sm'
										>
											{texts.nextFile}
										</Button>
									)
								}
								icon='check-circle'
								title={
									diff.hasOnlyEnds
										? texts.hasOnlyEnds
										: isEqual || isOfFolder
											? texts.noneLeft
											: git.noDifference
								}
							/>
						)}
						{versions && !versions.binary && (
							<div
								className={styles.viewer}
								hidden={isEmpty === true}
							>
								<DiffViewer
									authors={
										isBlaming && canBlame ? words : null
									}
									blame={blame}
									renderAuthor={(part, close) => (
										<AuthorDetail
											dir={shown.dir}
											onDone={close}
											part={part}
										/>
									)}
									current={at === -1 ? undefined : parts[at]}
									foldsRemoved={foldsRemoved}
									hasFolds={look.hasFolds}
									isEditable={isEditable}
									key={key}
									labels={{
										after: `${texts.after}: ${path}`,
										before: `${texts.before}: ${path}`,
										diff: git.diffOf(path),
										editNote: texts.edit,
										folded: texts.folded,
										map: texts.map,
										removeNote: texts.removeNote,
									}}
									mode={mode}
									draft={mine}
									modified={versions.modified}
									notes={ownNotes}
									onDiff={(next) =>
										setFound({ diff: next, of: key })
									}
									onEdit={(text) =>
										setDraft(
											text ===
												versions.modified.replaceAll(
													/\r\n?/gu,
													'\n',
												)
												? null
												: text,
										)
									}
									onEditNote={(id) =>
										setEditedNote(
											notes.find(
												(note) => note.id === id,
											) ?? null,
										)
									}
									onPick={(index) =>
										setCurrent({ index, of: key })
									}
									onRemoveNote={(id) =>
										setNotes(
											notes.filter(
												(note) => note.id !== id,
											),
										)
									}
									onSave={save}
									options={look}
									original={versions.original}
									path={path}
									ref={viewer}
									renderBlock={
										canPart
											? (index, of) => (
													<>
														<Tooltip
															content={`${isStaged ? texts.unstageBlock : texts.stageBlock} (Alt+S)`}
															describes={false}
														>
															<button
																aria-label={
																	isStaged
																		? texts.unstageBlock
																		: texts.stageBlock
																}
																className={
																	styles.part
																}
																data-action='take'
																onClick={() =>
																	act(
																		isStaged
																			? 'unstage'
																			: 'stage',
																		wholeBlock(
																			of,
																			index,
																		),
																	)
																}
																type='button'
															>
																{isStaged
																	? '−'
																	: '+'}
															</button>
														</Tooltip>
														{isUnstaged &&
															versions.originalId !==
																null && (
																<Tooltip
																	content={
																		texts.discardBlock
																	}
																	describes={
																		false
																	}
																>
																	<button
																		aria-label={
																			texts.discardBlock
																		}
																		className={
																			styles.part
																		}
																		data-action='leave'
																		onClick={() =>
																			act(
																				'discard',
																				wholeBlock(
																					of,
																					index,
																				),
																			)
																		}
																		type='button'
																	>
																		↶
																	</button>
																</Tooltip>
															)}
													</>
												)
											: undefined
									}
									renderChosen={(lines, of) => {
										const rows = rowsIn(
											of,
											lines.side,
											lines.from,
											lines.to,
										);

										return (
											<ChosenBar
												actions={
													canPart &&
													rows.size > 0 && (
														<>
															<Button
																icon={
																	isStaged
																		? 'minus'
																		: 'plus'
																}
																onClick={() =>
																	act(
																		isStaged
																			? 'unstage'
																			: 'stage',
																		rows,
																	)
																}
																size='sm'
																variant='ghost'
															>
																{isStaged
																	? texts.unstageLines
																	: texts.stageLines}
															</Button>
															{isUnstaged &&
																versions.originalId !==
																	null && (
																	<Button
																		icon='undo'
																		onClick={() =>
																			act(
																				'discard',
																				rows,
																			)
																		}
																		size='sm'
																		variant='ghost'
																	>
																		{
																			texts.discardLines
																		}
																	</Button>
																)}
														</>
													)
												}
												key={`${lines.side}${lines.from}-${lines.to}`}
												onNote={(text) =>
													addNote(lines, text)
												}
											/>
										);
									}}
								/>
							</div>
						)}
						{editedNote && (
							<div className={styles.editNote}>
								<Textarea
									aria-label={texts.noteHint}
									data-takes-files
									ref={takeFocus}
									onChange={(event) =>
										setEditedNote({
											...editedNote,
											text: event.currentTarget.value,
										})
									}
									rows={3}
									value={editedNote.text}
								/>
								<Button
									onClick={() => {
										const text = editedNote.text.trim();

										setNotes(
											notes.flatMap((note) =>
												note.id === editedNote.id
													? text
														? [
																{
																	...note,
																	lines: noteLines(
																		text,
																	),
																	text,
																},
															]
														: []
													: [note],
											),
										);
										setEditedNote(null);
									}}
									size='sm'
								>
									{texts.saveNote}
								</Button>
							</div>
						)}
						{mine !== null && (
							<div className={styles.unsaved}>
								<span>{texts.editable}</span>
								<Button icon='check' onClick={save} size='sm'>
									{`${all.viewers.save} (Ctrl+S)`}
								</Button>
							</div>
						)}
					</div>
				</div>
				<ReviewNotes dir={shown.dir} />
			</ViewerShell>
		</div>
	);
};

/**
 * Where changes are looked at: a file before and after, with the others beside it. Its
 * parts can be staged, taken out or discarded one by one, and what the person writes
 * about them is handed to an agent.
 *
 * @param props - diff pane props
 * @param props.dir - the repository it was opened for
 *
 * @returns diff pane
 */
export const DiffPane = ({ dir }: { dir: string }) => {
	const texts = useAppTexts().git.review;
	const shown = useAtomValue(shownDiffAtom);
	const show = useSetAtom(shownDiffAtom);
	const files = useReviewFiles(shown);
	const first = files.at(0);
	const beside = shown
		? [1, -1].flatMap((step): ShownDiff[] => {
				const next = shown.historyOf
					? undefined
					: fileAt(files, shown, step);

				return next
					? [
							{
								dir: shown.dir,
								originalPath: next.originalPath,
								path: next.path,
								source: next.source,
							},
						]
					: [];
			})
		: [];
	const ready = useReadyDiff(shown, beside);

	// it was opened by another window, or before anything was chosen
	useEffect(() => {
		if (!shown && first)
			show({
				dir,
				originalPath: first.originalPath,
				path: first.path,
				source: first.source,
			});
	}, [dir, first, show, shown]);

	if (!shown)
		return (
			<EmptyState icon='columns' title={texts.empty}>
				{texts.emptyHint}
			</EmptyState>
		);

	return <Review files={files} shown={ready ?? shown} />;
};
