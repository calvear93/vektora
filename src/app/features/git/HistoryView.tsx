import {
	Alert,
	Badge,
	EmptyState,
	formatNumber,
	HoverCard,
	Icon,
	Input,
	Spinner,
	useLocale,
	useTheme,
	VirtualList,
	type VirtualListHandle,
} from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import {
	type CSSProperties,
	useDeferredValue,
	useEffect,
	useEffectEvent,
	useRef,
	useState,
} from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ipc } from '../../ipc/ipc.ts';
import { BarTools } from '../viewers/shell/BarTools.tsx';
import { ViewerShell } from '../viewers/shell/ViewerShell.tsx';
import { MoreRow } from '../lists/MoreRow.tsx';
import { useParts } from '../lists/parts.hook.ts';
import { MENU_ICONS } from '../menus/menu-icons.ts';
import { type MenuItem, showMenu } from '../menus/menu.model.ts';
import { BranchList } from './BranchList.tsx';
import { CommitCard } from './CommitCard.tsx';
import { CommitDetail } from './CommitDetail.tsx';
import { type GitActions, useGitActions } from './git-actions.hook.ts';
import { agoOf, type GraphCommit } from './git.model.ts';
import {
	gitBranchesAtom,
	gitDirAtom,
	gitTurnAtom,
	gitViewAtom,
	loadBranchesAtom,
	shownCommitAtom,
} from './git.store.ts';
import {
	findCommits,
	type GraphRow,
	layoutGraph,
	readRefs,
	REF_TONES,
} from './graph.model.ts';
import { Lanes } from './Lanes.tsx';
import { ToolButton } from './ToolButton.tsx';
import card from './CommitCard.module.css';
import styles from './HistoryView.module.css';

/** How many commits are read at first, and how many more each time. */
const COMMITS = 300;

/** How many are read each time to find one that was asked for, and how far. */
const COMMITS_TO_FIND = 1000;
const LOOKED_THROUGH = 10_000;

/** The height of a row, in pixels: the lines of the graph meet from one to the next. */
const ROW = 28;
const TOUCH_ROW = 40;

/** What is over the first commit: what is not in one yet. */
const WORKING = 'working';

/** A row of the graph: a commit, or what is not in one yet. */
type HistoryRow = GraphRow | typeof WORKING;

const keyOf = (row: HistoryRow) => (row === WORKING ? row : row.commit.hash);

/** What can be done with a commit, as the items of its menu. */
const commitMenu = (
	{ hash, subject }: GraphCommit,
	texts: ReturnType<typeof useAppTexts>['git'],
	actions: GitActions,
): MenuItem[] => {
	const short = hash.slice(0, 7);

	return [
		{
			id: 'branch',
			icon: MENU_ICONS.newBranch,
			label: texts.branchFromHere,
			onSelect: () => void actions.create(hash, short),
		},
		{
			id: 'tag',
			icon: MENU_ICONS.newTag,
			label: texts.tagHere,
			onSelect: () => void actions.tag(hash),
		},
		{ type: 'separator' },
		{
			id: 'copy',
			icon: MENU_ICONS.copyHash,
			label: texts.copyHash,
			onSelect: () => void actions.copy(hash),
		},
		{
			id: 'copy-subject',
			icon: MENU_ICONS.copyMessage,
			label: texts.copyMessage,
			onSelect: () => void actions.copy(subject),
		},
		{ type: 'separator' },
		{
			id: 'pick',
			icon: MENU_ICONS.cherryPick,
			label: texts.cherryPick,
			onSelect: () => actions.cherryPick(hash),
		},
		{
			id: 'revert',
			icon: MENU_ICONS.revert,
			label: texts.revert,
			onSelect: () => void actions.revert(hash, subject),
		},
	];
};
export interface HistoryViewProps {
	/** The folder of the repository. */
	dir: string;
}

/**
 * The history of a repository in a tab: its branches at one side, the graph of their
 * commits, and what the chosen one did. Branches and commits have their menus.
 *
 * @param props - history view props
 *
 * @returns history view
 */
export const HistoryView = ({ dir }: HistoryViewProps) => {
	const texts = useAppTexts().git;
	const { locale } = useLocale();
	const { density } = useTheme();
	const actions = useGitActions();
	const loadBranches = useSetAtom(loadBranchesAtom);
	const [shownCommit, setShownCommit] = useAtom(shownCommitAtom);
	const isCurrentDir = useAtomValue(gitDirAtom) === dir;
	const status = useAtomValue(gitViewAtom)?.status;
	const branches = useAtomValue(gitBranchesAtom);
	const turn = useAtomValue(gitTurnAtom);
	const [chosen, setChosen] = useState<string | null>(null);
	const list = useRef<VirtualListHandle>(null);
	const [query, setQuery] = useState('');
	const wanted = useDeferredValue(query);
	const height = density === 'touch' ? TOUCH_ROW : ROW;
	// read again when the branch moves: by the app, or by a terminal
	const head = isCurrentDir
		? `${status?.branch}:${status?.head}:${status?.ahead}:${status?.behind}`
		: undefined;
	const {
		error,
		hasMore,
		isLoading,
		isRead,
		items: commits,
		more,
	} = useParts({
		idOf: ({ hash }: GraphCommit) => hash,
		// another tab is on show: this one is read when the person comes back
		isOn: isCurrentDir,
		of: dir,
		read: (limit, skip) => ipc().git.graph(dir, limit, skip),
		size: COMMITS,
		turn: `${turn}:${head}`,
	});

	useEffect(() => {
		if (isCurrentDir) void loadBranches();
	}, [dir, head, isCurrentDir, loadBranches, turn]);

	const graph = layoutGraph(commits);
	const remotes = new Set(
		branches.filter(({ remote }) => remote).map(({ name }) => name),
	);
	const isFiltered = wanted.trim() !== '';
	const found = isFiltered
		? new Set(findCommits(commits, wanted).map(({ hash }) => hash))
		: null;
	const waiting = isCurrentDir && status ? status.files.length : 0;
	const rows: HistoryRow[] = found
		? graph.rows.filter(({ commit }) => found.has(commit.hash))
		: [...(waiting > 0 ? ([WORKING] as const) : []), ...graph.rows];

	// a commit that was asked for is chosen, once the graph has it
	const asked =
		shownCommit === null || !isCurrentDir
			? undefined
			: commits.find(({ hash }) => hash.startsWith(shownCommit))?.hash;
	const isMissing =
		shownCommit !== null &&
		isCurrentDir &&
		!asked &&
		hasMore &&
		!isLoading &&
		commits.length < LOOKED_THROUGH;

	const see = useEffectEvent((hash: string) =>
		list.current?.reveal(rows.findIndex((row) => keyOf(row) === hash)),
	);

	useEffect(() => {
		if (!asked) return;

		const frame = requestAnimationFrame(() => {
			setQuery('');
			setChosen(asked);
			setShownCommit(null);
		});

		return () => cancelAnimationFrame(frame);
	}, [asked, setShownCommit]);

	const lookFurther = useEffectEvent(() => more(COMMITS_TO_FIND));

	useEffect(() => {
		if (isMissing) lookFurther();
	}, [isMissing]);

	// the chosen one is seen, also once the search that hid it is gone
	useEffect(() => {
		if (!chosen || isFiltered) return;

		// opening it may take room from the graph: it is looked for after
		const frame = requestAnimationFrame(() => see(chosen));

		return () => cancelAnimationFrame(frame);
	}, [chosen, isFiltered]);

	const choose = (hash: string) => {
		setChosen(hash);
		// one that is still looked for would take its place
		setShownCommit(null);
	};

	if (error)
		return (
			<div className={styles.frame}>
				<Alert tone='danger'>{error}</Alert>
			</div>
		);
	if (!isRead)
		return (
			<div className={styles.frame}>
				<Spinner label={texts.loading} />
			</div>
		);

	const commit = commits.find(({ hash }) => hash === chosen);

	return (
		<div className={styles.frame}>
			<ViewerShell
				folder={dir.split(/[/\\]/u).slice(0, -1).join('/')}
				hint={dir}
				name={dir.split(/[/\\]/u).at(-1) || dir}
				lead={
					<Icon className={styles.mark} name='git-branch' size='sm' />
				}
				marks={isCurrentDir && status?.branch}
			>
				<BarTools>
					<Input
						aria-label={texts.historySearch}
						className={styles.search}
						onChange={(event) => setQuery(event.target.value)}
						placeholder={texts.historySearch}
						size='sm'
						spellCheck={false}
						value={query}
					/>
					<ToolButton
						icon='refresh'
						label={texts.fetch}
						onClick={() => void actions.fetch()}
					/>
				</BarTools>
				<div
					className={styles.root}
					data-has-commit={commit ? '' : undefined}
				>
					<nav
						aria-label={texts.branches}
						className={styles.branches}
					>
						<BranchList
							onPick={({ name }) => {
								const tip = commits.find(({ refs }) =>
									refs.includes(name),
								);

								setQuery('');
								if (!tip) return;

								choose(tip.hash);
								// it may be the chosen one, and out of sight
								list.current?.reveal(
									rows.findIndex(
										(row) => keyOf(row) === tip.hash,
									),
								);
							}}
						/>
					</nav>

					<div className={styles.main}>
						{rows.length === 0 && (
							<EmptyState
								compact
								headingLevel={3}
								icon='git-commit'
								title={
									isFiltered
										? texts.noCommitFound
										: texts.noCommits
								}
							/>
						)}
						<VirtualList
							aria-label={texts.graph}
							arrows
							as='ol'
							className={styles.graph}
							handle={list}
							itemKey={keyOf}
							items={rows}
							onArrow={(row) => {
								if (row !== WORKING) choose(row.commit.hash);
							}}
							renderRow={(row, place) => {
								if (row === WORKING)
									return (
										<li
											{...place}
											className={styles.working}
										>
											{texts.workingTree(waiting)}
										</li>
									);

								const { author, date, hash, refs, subject } =
									row.commit;

								return (
									<li {...place}>
										<HoverCard
											// at the end of the row: the names of the ones under it stay in reach
											align='end'
											className={card.hover}
											content={
												<CommitCard
													commit={row.commit}
													dir={dir}
												/>
											}
											// what the chosen one says is open under the graph
											disabled={hash === chosen}
											rests
										>
											<button
												aria-pressed={hash === chosen}
												className={styles.commit}
												data-commit={hash}
												onClick={() => choose(hash)}
												onContextMenu={(event) => {
													// the pane has a menu of its own
													event.stopPropagation();
													choose(hash);
													showMenu(
														event,
														commitMenu(
															row.commit,
															texts,
															actions,
														),
														{ label: subject },
													);
												}}
												type='button'
											>
												{/* a list with gaps has no lines to draw */}
												{!isFiltered && (
													<Lanes
														height={height}
														row={row}
														width={graph.width}
													/>
												)}
												{readRefs(refs, remotes).map(
													({ kind, name }) => (
														<Badge
															className={
																styles.ref
															}
															key={`${kind}:${name}`}
															size='sm'
															tone={
																REF_TONES[kind]
															}
														>
															{name}
														</Badge>
													),
												)}
												<span
													className={styles.subject}
												>
													{subject}
												</span>
												<span className={styles.author}>
													{author}
												</span>
												<span className={styles.when}>
													{agoOf(date, locale)}
												</span>
												<span className={styles.hash}>
													{hash.slice(0, 7)}
												</span>
											</button>
										</HoverCard>
									</li>
								);
							}}
							style={{ '--row': `${height}px` } as CSSProperties}
						>
							{hasMore && (
								<li className={styles.more}>
									{isFiltered && (
										<span>
											{texts.searchedIn(
												formatNumber(
													commits.length,
													locale,
												),
											)}
										</span>
									)}
									<MoreRow
										count={commits.length}
										// a search with few results would read all there is
										isAuto={!isFiltered}
										isLoading={isLoading}
										onMore={more}
									/>
								</li>
							)}
						</VirtualList>
					</div>

					{commit && (
						<CommitDetail
							commit={commit}
							dir={dir}
							// another commit starts from nothing read
							key={commit.hash}
							// it may be further than what was read
							onChoose={setShownCommit}
							onClose={() => setChosen(null)}
							onMenu={(at) =>
								showMenu(
									at,
									commitMenu(commit, texts, actions),
									{ label: commit.subject },
								)
							}
						/>
					)}
				</div>
			</ViewerShell>
		</div>
	);
};
