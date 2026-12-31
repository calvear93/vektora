import {
	Alert,
	Button,
	DropdownMenu,
	DropdownMenuGroup,
	DropdownMenuSeparator,
	EmptyState,
	HoverCard,
	Icon,
	Input,
	Select,
	Spinner,
	Textarea,
	toast,
	Tooltip,
	useDialogs,
	useLocale,
	VirtualList,
	type VirtualRowProps,
} from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { type CSSProperties, useEffect, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ipc } from '../../ipc/ipc.ts';
import { configOf, updateConfigAtom } from '../../store/config.store.ts';
import {
	activeProviderAtom,
	agentActivityAtom,
	agentPanesAtom,
} from '../agents/agents.store.ts';
import { typeLine } from '../agents/bar/agent-send.ts';
import { FileIcon } from '../file-icon/FileIcon.tsx';
import { MoreRow } from '../lists/MoreRow.tsx';
import { useParts } from '../lists/parts.hook.ts';
import { MENU_ICONS } from '../menus/menu-icons.ts';
import { MenuEntry, type MenuItem, showMenu } from '../menus/menu.model.ts';
import { SpelledField } from '../spelling/SpelledField.tsx';
import { folderName } from '../workspace/tabs.model.ts';
import { openDocumentAtom } from '../workspace/workspace.store.ts';
import { CommitCard } from './CommitCard.tsx';
import { BranchPicker } from './BranchPicker.tsx';
import { isFolder } from './changes/change-tree.model.ts';
import { ChangeFolderRow } from './changes/ChangeFolderRow.tsx';
import { useChangeRows } from './changes/changes-view.hook.ts';
import { TreeToggle } from './changes/TreeToggle.tsx';
import {
	COMMIT_TYPES,
	type CommitAgent,
	commitAgents,
	commitRequest,
	parseSubject,
	pickCommitAgent,
	styleProblem,
	withPrefix,
} from './commit-style.model.ts';
import { useGitActions } from './git-actions.hook.ts';
import {
	agoOf,
	canCommit,
	fileFolder,
	fileName,
	type GitCommit,
	type GitFile,
	type GitStash,
	type GitStatus,
	stagedFiles,
	stateLetter,
	stateTone,
	unstagedFiles,
	unstagedPaths,
} from './git.model.ts';
import {
	commitAskAtom,
	gitBusyAtom,
	gitDirAtom,
	gitMessageAtom,
	gitRunAtom,
	gitStashesAtom,
	gitTurnAtom,
	gitViewAtom,
	lastAgentPanesAtom,
	loadStashesAtom,
	openHistoryAtom,
	reason,
	refreshGitAtom,
	showDiffAtom,
} from './git.store.ts';
import { showConflictAtom } from './merge/merge.store.ts';
import { useGitCounts } from './review/counts.hook.ts';
import { gitCountsAtom } from './review/review.store.ts';
import { useCompactGit, useSensitive } from './sensitive.hook.ts';
import { SyncButton } from './SyncButton.tsx';
import { Worktrees } from './Worktrees.tsx';
import card from './CommitCard.module.css';
import styles from './GitPanel.module.css';
import tools from '../tool-order/tools.module.css';

/** How many of the last commits are listed at first, and how many more each time. */
const HISTORY = 20;

/** Which changes of the files are listed. */
type FileKind = 'conflict' | 'staged' | 'unstaged';

interface FileRowProps {
	/** How deep it is in the tree. */
	depth: number;
	file: GitFile;
	/** Whether its folder is told beside its name. */
	hasFolder: boolean;
	kind: FileKind;
	root: string;
	/** Its place in the list. */
	row: VirtualRowProps;
}

/**
 * A changed file: what happened to it, its name, and what can be done with it.
 *
 * @param props - file row props
 *
 * @returns file row
 */
const FileRow = ({ depth, file, hasFolder, kind, root, row }: FileRowProps) => {
	const texts = useAppTexts().git;
	const dialogs = useDialogs();
	const { copy } = useGitActions();
	const run = useSetAtom(gitRunAtom);
	const openDocument = useSetAtom(openDocumentAtom);
	const showDiff = useSetAtom(showDiffAtom);
	const showConflict = useSetAtom(showConflictAtom);
	const counts = useAtomValue(gitCountsAtom)?.counts.find(
		(count) =>
			count.path === file.path && count.staged === (kind === 'staged'),
	);
	const isStaged = kind === 'staged';
	const state = isStaged ? file.staged : file.unstaged;
	const name = fileName(file.path);

	if (!state) return null;

	const openFile = () => openDocument({ path: `${root}/${file.path}` });
	const seeChanges = () =>
		showDiff({
			dir: root,
			originalPath: file.originalPath,
			path: file.path,
			source: isStaged ? 'staged' : 'unstaged',
		});
	const settle = () => showConflict({ dir: root, path: file.path });
	const stage = () =>
		void run({
			run: (dir) => ipc().git.stage(dir, [file.path]),
			scope: 'index',
		});
	const unstage = () =>
		void run({
			run: (dir) => ipc().git.unstage(dir, unstagedPaths([file])),
			scope: 'index',
		});

	const discard = async () => {
		const isSure = await dialogs.confirm({
			confirmLabel: texts.discard,
			icon: 'undo',
			title: texts.discardTitle(name),
			tone: 'danger',
			message:
				state === 'untracked'
					? texts.discardUntracked
					: texts.discardMessage,
		});

		if (isSure)
			void run({
				run: (dir) => ipc().git.discard(dir, [file.path]),
				scope: 'index',
			});
	};

	const menu: MenuItem[] = [
		file.conflict
			? {
					id: 'settle',
					icon: MENU_ICONS.openMerge,
					label: texts.mergeView.open,
					onSelect: settle,
				}
			: {
					id: 'changes',
					icon: MENU_ICONS.changes,
					label: texts.showChanges,
					onSelect: seeChanges,
				},
		{
			id: 'open',
			disabled: state === 'deleted',
			icon: MENU_ICONS.open,
			label: texts.openFile,
			onSelect: openFile,
		},
		{ type: 'separator' },
		{
			id: 'copy',
			icon: MENU_ICONS.copy,
			label: texts.copyPath,
			onSelect: () => void copy(file.path),
		},
		{ type: 'separator' },
		isStaged
			? {
					id: 'unstage',
					icon: MENU_ICONS.unstage,
					label: texts.unstage,
					onSelect: unstage,
				}
			: {
					id: 'stage',
					icon: file.conflict
						? MENU_ICONS.markResolved
						: MENU_ICONS.stage,
					label: file.conflict ? texts.markResolved : texts.stage,
					onSelect: stage,
				},
		...(isStaged || file.conflict
			? []
			: ([
					{ type: 'separator' },
					{
						id: 'discard',
						icon: MENU_ICONS.discard,
						label: texts.discard,
						tone: 'danger',
						onSelect: () => void discard(),
					},
				] satisfies MenuItem[])),
	];
	return (
		<li
			{...row}
			className={styles.file}
			data-in-tree={!hasFolder || undefined}
			style={{ '--depth': depth } as CSSProperties}
		>
			<button
				className={styles.fileOpen}
				data-deleted={state === 'deleted' || undefined}
				onClick={file.conflict ? settle : seeChanges}
				onContextMenu={(event) =>
					showMenu(event, menu, { label: name })
				}
				title={`${file.path}: ${file.conflict ? texts.conflict : texts.states[state]}`}
				type='button'
			>
				<span
					className={styles.letter}
					data-tone={file.conflict ? 'danger' : stateTone(state)}
				>
					{file.conflict ? '!' : stateLetter(state)}
				</span>
				<FileIcon path={file.path} />
				<span className={styles.fileName}>{name}</span>
				<span className={styles.fileFolder}>
					{hasFolder && fileFolder(file.path)}
				</span>
				{counts && !file.conflict && (
					<span
						aria-label={texts.review.counts(
							counts.added,
							counts.removed,
						)}
						className={styles.lines}
					>
						{counts.added > 0 && <ins>+{counts.added}</ins>}
						{counts.removed > 0 && <del>−{counts.removed}</del>}
					</span>
				)}
			</button>
			<span className={styles.fileActions}>
				{isStaged ? (
					<Button
						icon='minus'
						iconOnly
						onClick={unstage}
						size='sm'
						variant='ghost'
					>
						{`${texts.unstage} ${name}`}
					</Button>
				) : (
					<>
						{!file.conflict && (
							<Button
								icon='trash'
								iconOnly
								onClick={() => void discard()}
								size='sm'
								variant='ghost'
							>
								{`${texts.discard} ${name}`}
							</Button>
						)}
						<Button
							icon={file.conflict ? 'check' : 'plus'}
							iconOnly
							onClick={stage}
							size='sm'
							variant='ghost'
						>
							{`${file.conflict ? texts.markResolved : texts.stage} ${name}`}
						</Button>
					</>
				)}
			</span>
		</li>
	);
};

interface FileListProps {
	files: readonly GitFile[];
	/** Which of its changes are listed. */
	kind: FileKind;
	root: string;
}

/**
 * The changed files of a section, each with what happened to it and what can be done
 * with it; in their folders when the person wants a tree.
 *
 * @param props - file list props
 *
 * @returns file list
 */
const FileList = ({ files, kind, root }: FileListProps) => {
	const texts = useAppTexts().git;
	const dialogs = useDialogs();
	const run = useSetAtom(gitRunAtom);
	const { isTree, rows, toggle } = useChangeRows(`${root}|${kind}`, files);
	const isStaged = kind === 'staged';

	const move = (inside: readonly GitFile[]) => {
		const paths = inside.map(({ path }) => path);

		void run({
			run: (dir) =>
				isStaged
					? ipc().git.unstage(dir, unstagedPaths(inside))
					: ipc().git.stage(dir, paths),
			scope: 'index',
		});
	};

	const discard = async (name: string, inside: readonly GitFile[]) => {
		const isSure = await dialogs.confirm({
			confirmLabel: texts.discard,
			message: texts.discardFolder(inside.length),
			icon: 'undo',
			title: texts.discardTitle(name),
			tone: 'danger',
		});

		if (isSure)
			void run({
				run: (dir) =>
					ipc().git.discard(
						dir,
						inside.map(({ path }) => path),
					),
				scope: 'index',
			});
	};

	return (
		<VirtualList
			arrows
			className={styles.files}
			itemKey={(item) =>
				// a folder git does not know is told as a file, by the same name
				isFolder(item) ? `//${item.path}` : item.file.path
			}
			items={rows}
			renderRow={(item, row) => {
				if (!isFolder(item))
					return (
						<FileRow
							depth={item.depth}
							file={item.file}
							hasFolder={!isTree}
							kind={kind}
							root={root}
							row={row}
						/>
					);

				const { files: inside, name } = item;
				const label = isStaged ? texts.unstage : texts.stage;
				const icon = isStaged ? MENU_ICONS.unstage : MENU_ICONS.stage;

				return (
					<ChangeFolderRow
						folder={item}
						menu={[
							{
								id: 'move',
								icon,
								label,
								onSelect: () => move(inside),
							},
							...(kind === 'unstaged'
								? ([
										{ type: 'separator' },
										{
											id: 'discard',
											icon: MENU_ICONS.discard,
											label: texts.discard,
											tone: 'danger',
											onSelect: () =>
												void discard(name, inside),
										},
									] satisfies MenuItem[])
								: []),
						]}
						onToggle={toggle}
						row={row}
					>
						{kind === 'conflict' ? null : (
							<Button
								icon={icon}
								iconOnly
								onClick={() => move(inside)}
								size='sm'
								variant='ghost'
							>
								{`${label} ${name}`}
							</Button>
						)}
					</ChangeFolderRow>
				);
			}}
		/>
	);
};

/**
 * What git left halfway: what it is, what is missing, and how it ends.
 *
 * @param props - operation props
 * @param props.status - the state of the repository
 *
 * @returns operation; nothing when git left nothing halfway
 */
const Operation = ({ status }: { status: GitStatus }) => {
	const texts = useAppTexts().git;
	const dialogs = useDialogs();
	const { act } = useGitActions();
	const isBusy = useAtomValue(gitBusyAtom);
	const showConflict = useSetAtom(showConflictAtom);
	const waiting = status.files.filter(({ conflict }) => conflict);
	const conflicts = waiting.length;

	if (!status.operation) return null;

	const abort = async () => {
		const isSure = await dialogs.confirm({
			confirmLabel: texts.abort,
			message: texts.abortMessage,
			title: texts.abortTitle,
			tone: 'danger',
		});

		if (isSure) void act({ kind: 'abort' }, texts.aborted);
	};

	return (
		<Alert title={texts.operations[status.operation]} tone='warning'>
			<div className={styles.operation}>
				<span>
					{conflicts > 0
						? texts.conflictsLeft(conflicts)
						: texts.conflictsDone}
				</span>
				<span className={styles.actions}>
					{conflicts > 0 && (
						<Button
							icon='git-merge'
							onClick={() =>
								showConflict({
									dir: status.root,
									path: waiting[0].path,
								})
							}
							size='sm'
						>
							{texts.mergeView.open}
						</Button>
					)}
					<Button
						disabled={isBusy || conflicts > 0}
						icon='check'
						onClick={() =>
							void act({ kind: 'continue' }, texts.continued)
						}
						size='sm'
						variant='outlined'
					>
						{texts.continue}
					</Button>
					<Button
						disabled={isBusy}
						onClick={() => void abort()}
						size='sm'
						variant='ghost'
					>
						{texts.abort}
					</Button>
				</span>
			</div>
		</Alert>
	);
};

/**
 * What is put aside in the repository, to bring back or to throw away.
 *
 * @returns stashes; nothing when nothing is put aside
 */
const Stashes = () => {
	const texts = useAppTexts().git;
	const { act, dropStash } = useGitActions();
	const stashes = useAtomValue(gitStashesAtom);
	const isBusy = useAtomValue(gitBusyAtom);
	const root = useAtomValue(gitViewAtom)?.status?.root;
	const showDiff = useSetAtom(showDiffAtom);

	if (stashes.length === 0) return null;

	const look = async (stash: GitStash) => {
		if (!root) return;

		try {
			const [hash, files] = await ipc().git.stashFiles(root, stash.index);

			if (files.length > 0)
				showDiff({
					dir: root,
					path: files[0].path,
					source: files[0].source ?? hash,
					stash,
				});
		} catch (error) {
			toast(reason(error), { tone: 'danger' });
		}
	};

	return (
		<section aria-label={texts.stashList} className={styles.section}>
			<h3 className={styles.heading}>
				{texts.stashList}
				<span className={styles.count}>{stashes.length}</span>
			</h3>
			<VirtualList
				arrows
				className={styles.files}
				itemKey={({ index }) => String(index)}
				items={stashes}
				renderRow={(stash, row) => (
					<li {...row} className={styles.file}>
						<button
							className={`${styles.fileOpen} ${styles.stashName}`}
							onClick={() => void look(stash)}
							title={stash.message}
							type='button'
						>
							<Icon name='inbox' size='sm' />
							<span className={styles.subject}>
								{stash.message}
							</span>
						</button>
						<span className={styles.fileActions}>
							<Button
								disabled={isBusy}
								icon='trash'
								iconOnly
								onClick={() => void dropStash(stash)}
								size='sm'
								variant='ghost'
							>
								{`${texts.stashDrop}: ${stash.message}`}
							</Button>
							<Button
								disabled={isBusy}
								icon='copy'
								iconOnly
								onClick={() =>
									void act({
										index: stash.index,
										kind: 'stashApply',
									})
								}
								size='sm'
								variant='ghost'
							>
								{`${texts.stashApply}: ${stash.message}`}
							</Button>
							<Button
								disabled={isBusy}
								icon='upload'
								iconOnly
								onClick={() =>
									void act({
										index: stash.index,
										kind: 'stashPop',
									})
								}
								size='sm'
								variant='ghost'
							>
								{`${texts.stashPop}: ${stash.message}`}
							</Button>
						</span>
					</li>
				)}
			/>
		</section>
	);
};

interface RepositoryProps {
	status: GitStatus;
}

/**
 * The repository of the current folder: its branch, its changes, and the commit
 * being written.
 *
 * @param props - repository props
 *
 * @returns repository
 */
const Repository = ({ status }: RepositoryProps) => {
	const texts = useAppTexts().git;
	const run = useSetAtom(gitRunAtom);
	const { locale } = useLocale();
	const actions = useGitActions();
	const loadStashes = useSetAtom(loadStashesAtom);
	const turn = useAtomValue(gitTurnAtom);
	const isBusy = useAtomValue(gitBusyAtom);
	const provider = useAtomValue(activeProviderAtom);
	const [message, setMessage] = useAtom(gitMessageAtom);
	const [isAsking, setAsking] = useState(false);
	const [asked, setAsked] = useAtom(commitAskAtom);
	const style = useAtomValue(configOf('git'))?.git.commitStyle ?? 'gitmoji';
	const agents = commitAgents(
		useAtomValue(agentPanesAtom),
		useAtomValue(agentActivityAtom),
		status.root,
	);
	const lastUsed = useAtomValue(lastAgentPanesAtom);
	const isWriting = isAsking || asked !== null;
	const subject = parseSubject(message);
	const problem = styleProblem(message, style);
	const known = COMMIT_TYPES.some(({ type }) => type === subject?.type);
	const auto = pickCommitAgent(agents, lastUsed);
	const openHistory = useSetAtom(openHistoryAtom);
	const isSensitive = useSensitive()(status.branch);
	const isCompact = useCompactGit();

	useGitCounts();
	const staged = stagedFiles(status);
	const conflicts = status.files.filter((file) => file.conflict);
	const unstaged = unstagedFiles(status).filter((file) => !file.conflict);
	// with nothing staged, every change goes in the commit
	const isAll = staged.length === 0;
	const branch = status.branch ?? texts.noBranch;
	const { root } = status;
	// the last commits are read again when one is made, or the branch changes
	// or by a terminal or an agent: the commit the head is on is another
	const head = `${status.branch}:${status.head}:${status.ahead}:${status.behind}`;
	const {
		hasMore,
		isLoading,
		items: history,
		more,
	} = useParts({
		of: root,
		size: HISTORY,
		turn: `${turn}:${head}`,
		idOf: ({ hash }: GitCommit) => hash,
		read: (limit, skip) => ipc().git.log(root, limit, skip),
	});

	useEffect(() => {
		void loadStashes();
	}, [root, loadStashes]);

	/** Has a session of its own write the message: it reads what is staged. */
	const generateApart = async () => {
		if (!provider) return toast(texts.noProvider, { tone: 'warning' });

		setAsking(true);

		try {
			setMessage(await ipc().git.commitMessage(root, provider.id));
		} catch (error) {
			toast(reason(error), { tone: 'danger' });
		} finally {
			setAsking(false);
		}
	};

	/** Asks an agent that is open, which already knows what changed. */
	const ask = ({ agentId, paneId, title }: CommitAgent) => {
		if (!typeLine(paneId, commitRequest(style, root)))
			return void generateApart();

		setAsked({ agentId, paneId, title });
	};

	const generate = () => {
		const agent = pickCommitAgent(agents, lastUsed);

		return agent ? ask(agent) : void generateApart();
	};

	const commit = async (isPushed = false) => {
		if (!canCommit(status, message) || isBusy) return;

		const isDone = await run({
			done: (hash) => texts.committed(String(hash)),
			run: async (dir) => {
				if (isAll) await ipc().git.stage(dir, []);

				return ipc().git.commit(dir, message);
			},
		});

		if (!isDone) return;

		setMessage('');
		if (isPushed) void actions.push();
	};

	// it tells, and stops nothing: the commit is made just the same
	const sensitive = isSensitive && (
		<div
			className={styles.sensitive}
			data-compact={isCompact || undefined}
			role='note'
		>
			<Icon name='shield-alert' size='sm' />
			<span>
				{isCompact ? texts.sensitiveBranch : texts.sensitiveOn(branch)}
			</span>
			<button
				disabled={isBusy}
				onClick={() => void actions.create()}
				type='button'
			>
				{texts.sensitiveLeave}
			</button>
		</div>
	);

	return (
		<>
			<div className={styles.repo}>
				<span className={styles.repoName} title={root}>
					{folderName(root)}
				</span>
				<Button
					icon='history'
					iconOnly
					onClick={() => openHistory()}
					size='sm'
					variant='ghost'
				>
					{texts.openHistory}
				</Button>
			</div>

			<div className={styles.where}>
				<BranchPicker
					className={styles.branchPicker}
					renderTrigger={(trigger) => (
						<Button
							{...trigger}
							aria-label={`${texts.branch}: ${branch}`}
							data-sensitive={isSensitive || undefined}
							disabled={isBusy}
							icon={isSensitive ? 'shield-alert' : 'git-branch'}
							iconEnd='chevron-down'
							size='sm'
							title={
								isSensitive ? texts.sensitiveOf(branch) : branch
							}
							variant='outlined'
						>
							<span className={styles.branchName}>
								{status.detached ? texts.detached : branch}
							</span>
						</Button>
					)}
				/>
				<SyncButton status={status} />
			</div>

			<Operation status={status} />

			<form
				className={styles.commit}
				onSubmit={(event) => {
					event.preventDefault();
					void commit();
				}}
			>
				{style === 'gitmoji' && (
					<div className={styles.commitKind}>
						<Select
							aria-label={texts.type}
							onChange={(event) =>
								setMessage(
									withPrefix(
										message,
										event.target.value,
										subject?.scope ?? '',
										style,
									),
								)
							}
							options={[
								...(known
									? []
									: [{ label: texts.typeNone, value: '' }]),
								...COMMIT_TYPES.map(({ emoji, type }) => ({
									label: `${emoji} ${type}`,
									value: type,
								})),
							]}
							size='sm'
							value={known ? subject!.type : ''}
						/>
						<Input
							aria-label={texts.scope}
							disabled={!known}
							onChange={(event) =>
								setMessage(
									withPrefix(
										message,
										subject!.type,
										event.target.value,
										style,
									),
								)
							}
							placeholder={texts.scope}
							size='sm'
							spellCheck={false}
							value={subject?.scope ?? ''}
						/>
					</div>
				)}
				<SpelledField path={root} place='commit' value={message}>
					<Textarea
						aria-label={texts.message}
						disabled={isWriting}
						onChange={(event) => setMessage(event.target.value)}
						onKeyDown={(event) => {
							// Ctrl+Enter commits, as in an editor
							if (
								event.key === 'Enter' &&
								(event.ctrlKey || event.metaKey)
							)
								event.currentTarget.form?.requestSubmit();
						}}
						placeholder={texts.messagePlaceholder}
						rows={3}
						size='sm'
						spellCheck={false}
						value={message}
					/>
				</SpelledField>
				{style === 'gitmoji' && problem && (
					<span className={styles.commitHint} role='status'>
						{texts.styleProblems[problem]}
					</span>
				)}
				{!isCompact && sensitive}
				<div className={styles.commitActions}>
					<Tooltip
						content={
							auto
								? texts.askHint(auto.title)
								: provider
									? texts.generateHint(provider.label)
									: texts.noProvider
						}
					>
						<Button
							disabled={
								staged.length === 0 ||
								isWriting ||
								(!provider && !auto)
							}
							icon='sparkles'
							iconOnly
							onClick={() => generate()}
							size='sm'
							variant='outlined'
						>
							{texts.generate}
						</Button>
					</Tooltip>
					<DropdownMenu
						icon='chevron-down'
						label={texts.askWho}
						renderTrigger={(trigger) => (
							<Button
								{...trigger}
								aria-label={texts.askWho}
								icon='chevron-down'
								iconOnly
								size='sm'
								variant='ghost'
							>
								{texts.askWho}
							</Button>
						)}
					>
						{agents.length > 0 && (
							<DropdownMenuGroup label={texts.askAgents}>
								{agents.map((agent) => (
									<MenuEntry
										disabled={
											!agent.isFree ||
											staged.length === 0 ||
											isWriting
										}
										icon={MENU_ICONS.agent}
										key={agent.paneId}
										onSelect={() => ask(agent)}
									>
										{agent.isFree
											? agent.title
											: texts.askBusy(agent.title)}
									</MenuEntry>
								))}
							</DropdownMenuGroup>
						)}
						<MenuEntry
							disabled={
								staged.length === 0 || isWriting || !provider
							}
							icon={MENU_ICONS.agentApart}
							onSelect={() => void generateApart()}
						>
							{texts.askApart}
						</MenuEntry>
					</DropdownMenu>
					{isAsking && <Spinner label={texts.generating} size='sm' />}
					<Button
						className={styles.commitMain}
						disabled={!canCommit(status, message) || isBusy}
						icon='git-commit'
						size='sm'
						type='submit'
						variant='solid'
					>
						{isAll && unstaged.length > 0
							? texts.commitAll(unstaged.length)
							: isCompact && isSensitive
								? texts.commitOn(branch)
								: texts.commit}
					</Button>
					<DropdownMenu
						align='end'
						icon='chevron-down'
						label={texts.commitMore}
					>
						<MenuEntry
							disabled={
								!canCommit(status, message) ||
								isBusy ||
								status.detached
							}
							icon={MENU_ICONS.push}
							iconTone='run'
							onSelect={() => void commit(true)}
						>
							{texts.commitPush}
						</MenuEntry>
						<MenuEntry
							disabled={isBusy || history.length === 0}
							icon={MENU_ICONS.edit}
							onSelect={() => void actions.amend()}
						>
							{texts.amendTitle}
						</MenuEntry>
						<DropdownMenuSeparator />
						<MenuEntry
							disabled={isBusy || status.files.length === 0}
							icon={MENU_ICONS.stash}
							onSelect={() => void actions.stash()}
						>
							{texts.stashTitle}
						</MenuEntry>
					</DropdownMenu>
				</div>
				{isCompact && sensitive}
				{asked && (
					<div className={styles.commitWaiting}>
						<Spinner label={texts.generating} size='sm' />
						<span>{texts.asking(asked.title)}</span>
						<Button
							onClick={() => setAsked(null)}
							size='sm'
							variant='ghost'
						>
							{texts.askCancel}
						</Button>
					</div>
				)}
			</form>

			{status.files.length === 0 && (
				<EmptyState
					compact
					headingLevel={3}
					icon='check-circle'
					title={texts.noChanges}
				>
					{texts.noChangesHint}
				</EmptyState>
			)}

			{conflicts.length > 0 && (
				<section
					aria-label={texts.conflicts}
					className={styles.section}
				>
					<div className={styles.sectionHead}>
						<h3 className={styles.heading}>
							{texts.conflicts}
							<span className={styles.count}>
								{conflicts.length}
							</span>
						</h3>
					</div>
					<FileList files={conflicts} kind='conflict' root={root} />
				</section>
			)}

			{staged.length > 0 && (
				<section aria-label={texts.staged} className={styles.section}>
					<div className={styles.sectionHead}>
						<h3 className={styles.heading}>
							{texts.staged}
							<span className={styles.count}>
								{staged.length}
							</span>
						</h3>
						<Button
							disabled={isBusy}
							onClick={() =>
								void run({
									run: (dir) =>
										ipc().git.unstage(
											dir,
											unstagedPaths(staged),
										),
									scope: 'index',
								})
							}
							size='sm'
							variant='ghost'
						>
							{texts.unstageAll}
						</Button>
					</div>
					<FileList files={staged} kind='staged' root={root} />
				</section>
			)}

			{unstaged.length > 0 && (
				<section aria-label={texts.changes} className={styles.section}>
					<div className={styles.sectionHead}>
						<h3 className={styles.heading}>
							{texts.changes}
							<span className={styles.count}>
								{unstaged.length}
							</span>
						</h3>
						<TreeToggle />
						<Button
							disabled={isBusy}
							onClick={() =>
								void run({
									run: (dir) => ipc().git.stage(dir, []),
									scope: 'index',
								})
							}
							size='sm'
							variant='ghost'
						>
							{texts.stageAll}
						</Button>
					</div>
					<FileList files={unstaged} kind='unstaged' root={root} />
				</section>
			)}

			<Worktrees root={status.root} />
			<Stashes />

			{history.length > 0 && (
				<section aria-label={texts.history} className={styles.section}>
					<div className={styles.sectionHead}>
						<h3 className={styles.heading}>{texts.history}</h3>
						<Button
							onClick={() => openHistory()}
							size='sm'
							variant='ghost'
						>
							{texts.seeAll}
						</Button>
					</div>
					<VirtualList
						arrows
						className={styles.files}
						itemKey={({ hash }) => hash}
						items={history}
						renderRow={({ author, date, hash, subject }, row) => (
							<li {...row} className={styles.file}>
								<HoverCard
									className={card.hover}
									content={
										<CommitCard
											commit={{
												author,
												date,
												hash,
												subject,
											}}
											dir={root}
										/>
									}
									rests
									side='right'
								>
									<button
										className={styles.commitRow}
										onClick={() => openHistory(hash)}
										type='button'
									>
										<span className={styles.subject}>
											{subject}
										</span>
										<span className={styles.when}>
											{agoOf(date, locale)}
										</span>
									</button>
								</HoverCard>
							</li>
						)}
					/>
					{hasMore && (
						<MoreRow
							count={history.length}
							isLoading={isLoading}
							onMore={more}
						/>
					)}
				</section>
			)}
		</>
	);
};

interface UntrustedProps {
	status: GitStatus;
}

/**
 * A repository that would have git run programs of its own: what they are, and what
 * lets git work in it. Nothing else of it is read until the person trusts it.
 *
 * @param props - untrusted props
 *
 * @returns untrusted repository
 */
const Untrusted = ({ status }: UntrustedProps) => {
	const texts = useAppTexts().git;
	const dialogs = useDialogs();
	const updateConfig = useSetAtom(updateConfigAtom);
	const refresh = useSetAtom(refreshGitAtom);
	const name = folderName(status.root);

	const trust = async () => {
		const isSure = await dialogs.confirm({
			confirmLabel: texts.trust,
			message: texts.trustConfirm,
			icon: 'shield-alert',
			title: texts.trustAsk(name),
			tone: 'danger',
		});

		if (!isSure) return;

		await updateConfig((config) => ({
			...config,
			git: {
				...config.git,
				trustedRepositories: [
					...config.git.trustedRepositories,
					status.root,
				],
			},
		}));
		await refresh(true);
	};

	return (
		<>
			<div className={styles.repo}>
				<span className={styles.repoName} title={status.root}>
					{name}
				</span>
			</div>
			<Alert title={texts.trustTitle} tone='warning'>
				{texts.trustHint}
			</Alert>
			<ul className={styles.commits}>
				{status.untrusted.map((setting) => (
					<li className={styles.setting} key={setting}>
						<span className={styles.hash}>{setting}</span>
					</li>
				))}
			</ul>
			<div className={styles.actions}>
				<Button
					icon='shield'
					onClick={() => void trust()}
					size='sm'
					variant='outlined'
				>
					{texts.trust}
				</Button>
			</div>
		</>
	);
};

/**
 * The git panel: the repository the current terminal is in, with its changes to
 * stage and commit, a message an AI tool writes when asked, and its branches.
 *
 * @returns git panel
 */
export const GitPanel = () => {
	const texts = useAppTexts().git;
	const dir = useAtomValue(gitDirAtom);
	const view = useAtomValue(gitViewAtom);
	const isBusy = useAtomValue(gitBusyAtom);
	const refresh = useSetAtom(refreshGitAtom);
	// what is shown is about the folder the person is in, not the one before
	const current = view?.dir === dir ? view : null;

	return (
		<section aria-label={texts.title} className={styles.panel}>
			<header className={styles.head}>
				<h2 className={styles.title}>{texts.title}</h2>
				{(isBusy || !current) && dir && <Spinner size='sm' />}
				<Button
					className={tools.tool}
					disabled={isBusy || !dir}
					icon='refresh'
					iconOnly
					onClick={() => void refresh(true)}
					size='sm'
					variant='ghost'
				>
					{texts.refresh}
				</Button>
			</header>

			{!dir && (
				<EmptyState
					compact
					headingLevel={3}
					icon='folder'
					title={texts.noFolder}
				>
					{texts.noFolderHint}
				</EmptyState>
			)}
			{dir && current?.error && (
				<p className={styles.hint}>{current.error}</p>
			)}
			{dir && current && !current.error && !current.status && (
				<EmptyState
					compact
					headingLevel={3}
					icon='git-branch'
					title={texts.noRepo}
				>
					{texts.noRepoHint(dir)}
				</EmptyState>
			)}
			{current?.status &&
				(current.status.untrusted.length > 0 ? (
					<Untrusted status={current.status} />
				) : (
					<Repository status={current.status} />
				))}
		</section>
	);
};
