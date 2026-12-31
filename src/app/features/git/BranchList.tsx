import {
	Button,
	Icon,
	Input,
	useLocale,
	VirtualList,
	type VirtualListHandle,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { type KeyboardEvent, type MouseEvent, useRef, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ipc } from '../../ipc/ipc.ts';
import { showMenu } from '../menus/menu.model.ts';
import { groupBranches, isRefName } from './branch.model.ts';
import { branchMenu, useGitActions } from './git-actions.hook.ts';
import { agoOf, type GitBranch } from './git.model.ts';
import {
	gitBranchesAtom,
	gitBusyAtom,
	gitRunAtom,
	gitViewAtom,
} from './git.store.ts';
import { useCompactGit, useSensitive } from './sensitive.hook.ts';
import styles from './BranchList.module.css';

export interface BranchListProps {
	/** Called, and waited for, before something is done: a list that floats closes. */
	onLeave?: () => Promise<void> | void;
	/** Chooses a branch to look at: to go to it, it is pressed twice. */
	onPick?: (branch: GitBranch) => void;
}

/**
 * The branches of the repository: one is searched for and gone to, made from what was
 * typed, or given its menu. The current one is first, then the ones worked on lately.
 *
 * @param props - branch list props
 *
 * @returns branch list
 */
export const BranchList = ({ onLeave, onPick }: BranchListProps) => {
	const all = useAppTexts();
	const texts = all.git;
	const { locale } = useLocale();
	const actions = useGitActions();
	const run = useSetAtom(gitRunAtom);
	const branches = useAtomValue(gitBranchesAtom);
	const isBusy = useAtomValue(gitBusyAtom);
	const current = useAtomValue(gitViewAtom)?.status?.branch ?? null;
	const isSensitive = useSensitive();
	const isCompact = useCompactGit();
	const root = useRef<HTMLDivElement>(null);
	const lists = useRef(new Map<string, VirtualListHandle | null>());
	const [query, setQuery] = useState('');
	const wanted = query.trim();
	const groups = groupBranches(branches, query);
	const isNew =
		isRefName(wanted) && !branches.some(({ name }) => name === wanted);

	const leave = async () => {
		setQuery('');
		await onLeave?.();
	};

	const goTo = async (branch: GitBranch) => {
		if (branch.current) return;

		await leave();
		void actions.switchTo(branch.name);
	};

	const create = async () => {
		await leave();
		void run({
			done: texts.switched(wanted),
			run: (dir) => ipc().git.createBranch(dir, wanted),
		});
	};

	const openMenu = (event: MouseEvent, branch: GitBranch) => {
		const box = event.currentTarget.getBoundingClientRect();
		// the list may close under the menu: it hangs from a place, not from a row
		const isPointer = event.type === 'contextmenu' && event.clientX > 0;

		event.preventDefault();
		// the pane it may be in has a menu of its own
		event.stopPropagation();
		showMenu(
			{
				clientX: isPointer ? event.clientX : box.left,
				clientY: isPointer ? event.clientY : box.bottom,
			},
			branchMenu(branch, current, texts, actions),
			{ label: texts.branchMenu(branch.name) },
		);
	};

	/**
	 * The arrows go from the search to the rows, and through them whatever their group,
	 * drawn or not; Home and End, to the first and the last. In the search they are of it.
	 */
	const move = (event: KeyboardEvent) => {
		const { key, target } = event;
		const isInSearch = target instanceof HTMLInputElement;

		if (
			key !== 'ArrowDown' &&
			key !== 'ArrowUp' &&
			(isInSearch || (key !== 'End' && key !== 'Home'))
		)
			return;

		const stops = groups.flatMap(({ branches: rows, id }) =>
			rows.map(({ name }, index) => ({ id, index, name })),
		);
		const end = isNew ? stops.length : stops.length - 1;
		const row =
			target instanceof Element ? target.closest('[data-name]') : null;
		const name = row instanceof HTMLElement ? row.dataset.name : undefined;
		// the search goes before the first one, and a new branch after the last
		const at = isInSearch
			? -1
			: name === undefined
				? stops.length
				: stops.findIndex((stop) => stop.name === name);
		const to = {
			ArrowDown: Math.min(at + 1, end),
			ArrowUp: Math.max(at - 1, -1),
			End: end,
			Home: 0,
		}[key];

		event.preventDefault();

		if (to < 0) root.current?.querySelector('input')?.focus();
		else if (to < stops.length)
			lists.current.get(stops[to].id)?.focus(stops[to].index);
		else
			root.current
				?.querySelector<HTMLElement>('[data-new-branch]')
				?.focus();
	};

	return (
		// eslint-disable-next-line jsx-a11y/no-static-element-interactions -- the arrows move between its controls
		<div className={styles.root} onKeyDown={move} ref={root}>
			<Input
				aria-label={all.status.branchSearch}
				onChange={(event) => setQuery(event.target.value)}
				onKeyDown={(event) => {
					if (event.key !== 'Enter' || wanted === '') return;

					event.preventDefault();

					// the first one found is the one meant; a name that finds none
					// is a new branch
					const first = groups[0]?.branches.find(
						(branch) => !branch.current,
					);

					if (first) void goTo(first);
					else if (isNew) void create();
				}}
				placeholder={all.status.branchSearch}
				size='sm'
				spellCheck={false}
				value={query}
			/>
			<div className={styles.groups}>
				{groups.map((group) => (
					<section key={group.id}>
						<h3 className={styles.heading}>
							{texts.branchGroups[group.id]}
							<span className={styles.count}>
								{group.branches.length}
							</span>
						</h3>
						<VirtualList
							className={styles.list}
							handle={(handle) => {
								lists.current.set(group.id, handle);
							}}
							itemKey={({ name }) => name}
							items={group.branches}
							renderRow={(branch, row) => (
								<li
									{...row}
									className={styles.row}
									data-current={branch.current || undefined}
									data-name={branch.name}
								>
									<button
										aria-current={
											branch.current || undefined
										}
										aria-label={branch.name}
										className={styles.branch}
										data-branch={branch.name}
										disabled={isBusy}
										onClick={() =>
											onPick
												? onPick(branch)
												: void goTo(branch)
										}
										onContextMenu={(event) =>
											openMenu(event, branch)
										}
										onDoubleClick={
											onPick && (() => void goTo(branch))
										}
										title={`${branch.name}\n${branch.subject}`}
										type='button'
									>
										<Icon
											name={
												branch.current
													? 'check'
													: branch.remote
														? 'cloud'
														: 'git-branch'
											}
											size='sm'
										/>
										<span className={styles.text}>
											<span className={styles.name}>
												{branch.name}
											</span>
											<span className={styles.detail}>
												{[
													agoOf(branch.date, locale),
													branch.subject,
												]
													.filter(Boolean)
													.join(' · ')}
											</span>
										</span>
										{!branch.remote &&
											isSensitive(branch.name) && (
												<span
													className={styles.sensitive}
													title={texts.sensitiveOf(
														branch.name,
													)}
												>
													<Icon
														label={
															isCompact
																? texts.sensitive
																: undefined
														}
														name='shield-alert'
														size='sm'
													/>
													{!isCompact &&
														texts.sensitive}
												</span>
											)}
										{branch.gone && (
											<span
												className={styles.gone}
												title={texts.goneHint}
											>
												{texts.gone}
											</span>
										)}
										{branch.behind > 0 && (
											<span
												aria-label={texts.behindOf(
													branch.behind,
												)}
												className={styles.track}
											>
												↓{branch.behind}
											</span>
										)}
										{branch.ahead > 0 && (
											<span
												aria-label={texts.aheadOf(
													branch.ahead,
												)}
												className={styles.track}
											>
												↑{branch.ahead}
											</span>
										)}
									</button>
									<Button
										className={styles.more}
										icon='more'
										iconOnly
										onClick={(event) =>
											openMenu(event, branch)
										}
										size='sm'
										variant='ghost'
									>
										{texts.branchMenu(branch.name)}
									</Button>
								</li>
							)}
						/>
					</section>
				))}
				{isNew && (
					<button
						className={styles.branch}
						data-new-branch
						disabled={isBusy}
						onClick={() => void create()}
						type='button'
					>
						<Icon name='plus' size='sm' />
						<span className={styles.text}>
							<span className={styles.name}>
								{all.status.createBranch(wanted)}
							</span>
							{current && (
								<span className={styles.detail}>
									{texts.from(current)}
								</span>
							)}
						</span>
					</button>
				)}
				{groups.length === 0 && !isNew && (
					<p className={styles.note}>{texts.noBranchFound}</p>
				)}
			</div>
		</div>
	);
};
