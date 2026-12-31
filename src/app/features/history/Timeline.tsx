import {
	Button,
	Icon,
	type IconName,
	toast,
	Tooltip,
	useLocale,
} from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { type KeyboardEvent, useId } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { errorWords } from '../../ipc/error-words.ts';
import { type FileVersion } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { configOf } from '../../store/config.store.ts';
import { holds } from '../files/files-place.model.ts';
import { nameOf, parentOf } from '../files/files.model.ts';
import { filesViewAtom } from '../files/files.store.ts';
import { agoOf, type FileCommit } from '../git/git.model.ts';
import {
	openHistoryAtom as openGitHistoryAtom,
	showDiffAtom,
} from '../git/git.store.ts';
import { MENU_ICONS } from '../menus/menu-icons.ts';
import { type MenuItem, showMenu } from '../menus/menu.model.ts';
import { openHistoryAtom } from './history.store.ts';
import { useLineCounts, useTimeline } from './timeline.hook.ts';
import {
	dayOf,
	type LocalSides,
	localSource,
	sidesOf,
	type TimelineEntry,
	type TimelineFilter,
	timelineOf,
	VERSION_ICONS,
} from './timeline.model.ts';
import { timelineFilterAtom, timelineOpenAtom } from './timeline.store.ts';
import styles from './Timeline.module.css';

const FILTERS: { filter: Exclude<TimelineFilter, 'all'>; icon: IconName }[] = [
	{ filter: 'local', icon: 'save' },
	{ filter: 'commits', icon: 'git-commit' },
];

/** The arrows go from an entry to the next one. */
const moveByKey = (event: KeyboardEvent<HTMLElement>) => {
	const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];

	if (!step) return;

	const entries = [
		...event.currentTarget.querySelectorAll<HTMLElement>('[data-entry]'),
	];
	const at = entries.findIndex((entry) => entry === document.activeElement);

	event.preventDefault();
	entries[at + step]?.focus();
};

/**
 * What happened to the file on show, under the list of files: the versions the app keeps
 * by itself and its commits, together. A press shows what each changed; its menu puts the
 * file back.
 *
 * @returns timeline
 */
export const Timeline = () => {
	const { fileHistory: words, git, timeline: texts } = useAppTexts();
	const { locale } = useLocale();
	const id = useId();
	const [isOpen, setOpen] = useAtom(timelineOpenAtom);
	const [filter, setFilter] = useAtom(timelineFilterAtom);
	const isCompact =
		useAtomValue(configOf('history'))?.history.timeline === 'compact';
	const tree = useAtomValue(filesViewAtom)?.root;
	const showDiff = useSetAtom(showDiffAtom);
	const openHistory = useSetAtom(openHistoryAtom);
	const openGitHistory = useSetAtom(openGitHistoryAtom);
	const { commits, file, isRead, readAgain, root, versions } =
		useTimeline(isOpen);
	const counts = useLineCounts(isOpen && !isCompact, file, versions);
	const entries = timelineOf(versions, commits, filter);
	const name = file ? nameOf(file) : '';
	const when = new Intl.DateTimeFormat(locale, {
		dateStyle: 'medium',
		timeStyle: 'short',
	});
	const month = new Intl.DateTimeFormat(locale, {
		month: 'long',
		year: 'numeric',
	});
	const ago = (at: number) => agoOf(new Date(at).toISOString(), locale);

	const compare = (version: FileVersion, sides: LocalSides) => {
		if (!file) return;

		// from the folder of the tree, so that it stays where it is
		const dir = tree && holds(tree, file) ? tree : parentOf(file);

		showDiff({
			dir,
			path: file.slice(dir.replace(/\/$/u, '').length + 1),
			source: localSource(sides),
			title: `${words.reasons[version.reason]}, ${ago(version.at)}`,
		});
	};
	const showCommit = ({ hash, originalPath, path }: FileCommit) => {
		if (root) showDiff({ dir: root, originalPath, path, source: hash });
	};
	const attempt = async (run: () => Promise<void>, done: string) => {
		try {
			await run();
			toast(done, { tone: 'success' });
		} catch (error) {
			toast(errorWords(error), { tone: 'danger' });
		}

		readAgain();
	};
	const menuOf = (entry: TimelineEntry): MenuItem[] => {
		if (!file) return [];

		if (entry.kind === 'commit')
			return [
				{
					id: 'changes',
					icon: MENU_ICONS.changes,
					label: git.showChanges,
					onSelect: () => showCommit(entry.commit),
				},
				{
					id: 'history',
					icon: MENU_ICONS.history,
					label: texts.showInHistory,
					onSelect: () => openGitHistory(entry.commit.hash),
				},
				{ type: 'separator' },
				{
					id: 'copy-hash',
					icon: MENU_ICONS.copyHash,
					label: git.copyHash,
					onSelect: () =>
						void attempt(
							() =>
								navigator.clipboard.writeText(
									entry.commit.hash,
								),
							texts.hashCopied,
						),
				},
			];

		const { version } = entry;
		const at = versions.indexOf(version);

		return [
			{
				id: 'with-now',
				icon: MENU_ICONS.changes,
				label: texts.compareWithNow,
				onSelect: () =>
					compare(version, { from: version.id, to: null }),
			},
			{
				id: 'with-before',
				disabled: !versions[at + 1],
				icon: MENU_ICONS.changes,
				label: texts.compareWithBefore,
				onSelect: () =>
					compare(version, {
						from: versions[at + 1]?.id ?? null,
						to: version.id,
					}),
			},
			{ type: 'separator' },
			{
				id: 'copy',
				icon: MENU_ICONS.copy,
				label: words.copy,
				onSelect: () =>
					void attempt(
						async () =>
							navigator.clipboard.writeText(
								await ipc().history.text(file, version.id),
							),
						words.copied,
					),
			},
			{
				id: 'restore',
				icon: MENU_ICONS.localHistory,
				label: words.restore,
				onSelect: () =>
					void attempt(
						() => ipc().history.restore(file, version.id),
						words.restored(name),
					),
			},
			{ type: 'separator' },
			{
				id: 'all',
				icon: MENU_ICONS.localHistory,
				label: texts.openAll,
				onSelect: () => openHistory(file),
			},
		];
	};

	const rowOf = (entry: TimelineEntry) => {
		const isCommit = entry.kind === 'commit';
		const title = isCommit
			? entry.commit.subject
			: words.reasons[entry.version.reason];
		const count = counts.get(entry.id);

		return (
			<li key={entry.id}>
				<button
					className={styles.entry}
					data-entry={isCommit ? 'commit' : entry.version.reason}
					onClick={() => {
						if (isCommit) showCommit(entry.commit);
						else
							compare(
								entry.version,
								sidesOf(versions, entry.version.id),
							);
					}}
					onContextMenu={(event) =>
						showMenu(event, menuOf(entry), { label: title })
					}
					title={`${title}\n${when.format(entry.at)}`}
					type='button'
				>
					<Icon
						name={
							isCommit
								? 'git-commit'
								: VERSION_ICONS[entry.version.reason]
						}
						size='xs'
					/>
					<span className={styles.what}>{title}</span>
					<span className={styles.about}>
						{!isCompact && isCommit && (
							<span className={styles.by}>
								{entry.commit.author} ·{' '}
								<code>{entry.commit.hash.slice(0, 7)}</code>{' '}
								·{' '}
							</span>
						)}
						{count && (
							<>
								<span
									aria-label={git.review.counts(
										count.added,
										count.removed,
									)}
									role='img'
								>
									<ins>+{count.added}</ins>{' '}
									<del>−{count.removed}</del>
								</span>
								{' · '}
							</>
						)}
						<time dateTime={new Date(entry.at).toISOString()}>
							{ago(entry.at)}
						</time>
					</span>
				</button>
			</li>
		);
	};
	const nameOfDay = (day: string, at: number) =>
		day === 'today' || day === 'yesterday' || day === 'week'
			? texts.days[day]
			: month.format(at);

	return (
		<section
			aria-label={texts.title}
			className={styles.timeline}
			data-look={isCompact ? 'compact' : 'detail'}
			data-open={isOpen || undefined}
			data-timeline=''
		>
			<div className={styles.head}>
				<button
					aria-controls={isOpen ? id : undefined}
					aria-expanded={isOpen}
					className={styles.toggle}
					onClick={() => setOpen(!isOpen)}
					type='button'
				>
					<Icon
						name={isOpen ? 'chevron-down' : 'chevron-right'}
						size='xs'
					/>
					<span>{texts.title}</span>
					<small>{name}</small>
				</button>
				{isOpen && file && (
					<div className={styles.tools}>
						{FILTERS.map(({ filter: one, icon }) => (
							<Tooltip
								content={texts.only[one]}
								describes={false}
								key={one}
							>
								<Button
									aria-pressed={filter === one}
									icon={icon}
									iconOnly
									onClick={() =>
										setFilter(filter === one ? 'all' : one)
									}
									size='sm'
									variant='ghost'
								>
									{texts.only[one]}
								</Button>
							</Tooltip>
						))}
						<Tooltip content={texts.openAll} describes={false}>
							<Button
								icon={MENU_ICONS.localHistory}
								iconOnly
								onClick={() => openHistory(file)}
								size='sm'
								variant='ghost'
							>
								{texts.openAll}
							</Button>
						</Tooltip>
					</div>
				)}
			</div>
			{isOpen && (
				// the arrows go through the entries, which are buttons
				// eslint-disable-next-line jsx-a11y/no-static-element-interactions
				<div className={styles.body} id={id} onKeyDown={moveByKey}>
					{!file && <p className={styles.none}>{texts.noFile}</p>}
					{file && isRead && entries.length === 0 && (
						<p className={styles.none}>{texts.none}</p>
					)}
					{isCompact ? (
						<ul className={styles.list}>{entries.map(rowOf)}</ul>
					) : (
						[...Map.groupBy(entries, ({ at }) => dayOf(at))].map(
							([day, some]) => (
								<section
									aria-label={nameOfDay(
										day,
										some[0]?.at ?? 0,
									)}
									key={day}
								>
									<h3 className={styles.day}>
										{nameOfDay(day, some[0]?.at ?? 0)}
									</h3>
									<ul className={styles.list}>
										{some.map(rowOf)}
									</ul>
								</section>
							),
						)
					)}
				</div>
			)}
		</section>
	);
};
