import {
	Alert,
	Badge,
	Button,
	Icon,
	type IconName,
	useLocale,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { type ReactNode, useEffect } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type Task, type TaskInfo } from '../../ipc/ipc.model.ts';
import { configOf } from '../../store/config.store.ts';
import {
	activeProviderAtom,
	loadCatalogAtom,
	orderedHarnessesAtom,
	canOpenAgentAtom,
	startAgentAtom,
} from '../agents/agents.store.ts';
import { HarnessMark } from '../agents/HarnessMark.tsx';
import { ProfileIcon } from '../profile-icon/ProfileIcon.tsx';
import { useAppActions } from '../shortcuts/actions.hook.ts';
import { shortcutLabel } from '../shortcuts/keybindings.ts';
import {
	refreshScheduleAtom,
	scheduleInfoAtom,
} from '../tasks/schedule.store.ts';
import { runsOpenAtom } from '../tasks/tasks.store.ts';
import { folderName } from '../workspace/tabs.model.ts';
import { defaultShellAtom, shellsAtom } from '../workspace/workspace.store.ts';
import {
	folderErrorAtom,
	openFolderAtom,
	pickFolderAtom,
} from './home.store.ts';
import { forgetFolderAtom, recentFoldersAtom } from './recents.store.ts';
import styles from './HomeView.module.css';

/** How many harnesses and tasks the home view lists; the rest are in their views. */
const LISTED = 5;

interface ActionTileProps {
	icon: IconName;
	label: string;
	hint?: string;
	keys?: string;
	onClick: () => void;
}

/**
 * One of the things to start from: what it does, a word on it and its shortcut.
 *
 * @param props - action tile props
 *
 * @returns action tile
 */
const ActionTile = ({ hint, icon, keys, label, onClick }: ActionTileProps) => (
	<button className={styles.tile} onClick={onClick} type='button'>
		<span className={styles.tileIcon}>
			<Icon name={icon} />
		</span>
		<span className={styles.tileText}>
			<span className={styles.tileLabel}>{label}</span>
			{hint && <span className={styles.tileHint}>{hint}</span>}
		</span>
		{keys && <kbd className={styles.keys}>{keys}</kbd>}
	</button>
);

interface HomeListProps {
	children: ReactNode;
	empty: string;
	isEmpty: boolean;
	title: string;
	action?: ReactNode;
}

/**
 * A list of the home view under its title; a line says so when it holds nothing.
 *
 * @param props - home list props
 *
 * @returns home list
 */
const HomeList = ({
	action,
	children,
	empty,
	isEmpty,
	title,
}: HomeListProps) => (
	<section aria-label={title} className={styles.list}>
		<header className={styles.listHead}>
			<h2 className={styles.listTitle}>{title}</h2>
			{action}
		</header>
		{isEmpty ? (
			<p className={styles.listEmpty}>{empty}</p>
		) : (
			<ul className={styles.rows}>{children}</ul>
		)}
	</section>
);

/**
 * What a window shows with no tab open: what to start from (a terminal, a folder,
 * an agent), the folders and the agents used last, and the tasks on a schedule.
 *
 * @returns home view
 */
export const HomeView = () => {
	const texts = useAppTexts();
	const { locale } = useLocale();
	const home = texts.home;
	const actions = useAppActions();
	const config = useAtomValue(configOf('keybindings', 'tasks'));
	const shells = useAtomValue(shellsAtom);
	const defaultShell = useAtomValue(defaultShellAtom);
	const harnesses = useAtomValue(orderedHarnessesAtom) ?? [];
	const provider = useAtomValue(activeProviderAtom);
	const schedule = useAtomValue(scheduleInfoAtom);
	const folders = useAtomValue(recentFoldersAtom);
	const folderError = useAtomValue(folderErrorAtom);
	const loadCatalog = useSetAtom(loadCatalogAtom);
	const refreshSchedule = useSetAtom(refreshScheduleAtom);
	const openFolder = useSetAtom(openFolderAtom);
	const pickFolder = useSetAtom(pickFolderAtom);
	const forgetFolder = useSetAtom(forgetFolderAtom);
	const canOpen = useAtomValue(canOpenAgentAtom);
	const startAgent = useSetAtom(startAgentAtom);
	const openRuns = useSetAtom(runsOpenAtom);
	const keys = config?.keybindings ?? {};
	const tasks = config?.tasks ?? [];

	// what the lists show is read once the view is on show
	useEffect(() => {
		void loadCatalog();
		void refreshSchedule();
	}, [loadCatalog, refreshSchedule]);

	const listed = harnesses.slice(0, LISTED);
	const when = new Intl.DateTimeFormat(locale, {
		dateStyle: 'medium',
		timeStyle: 'short',
	});

	const stateOf = (task: Task, seen: TaskInfo | undefined) => {
		if (seen?.problem) return seen.problem;
		if (!task.enabled) return home.taskOff;
		if (seen?.next) return home.taskNext(when.format(new Date(seen.next)));

		return task.cron;
	};

	return (
		<div className={styles.home}>
			<div className={styles.inner}>
				<header className={styles.head}>
					<h1 className={styles.title}>{home.title}</h1>
					<p className={styles.lead}>{home.lead}</p>
				</header>

				{!defaultShell && (
					<Alert tone='warning'>
						{texts.terminal.noShell}. {texts.terminal.noShellHint}
					</Alert>
				)}
				{folderError && <Alert tone='danger'>{folderError}</Alert>}

				<div className={styles.tiles}>
					<ActionTile
						hint={defaultShell?.label}
						icon='terminal'
						keys={shortcutLabel(keys.newTab)}
						label={home.newTerminal}
						onClick={() => actions.newTab()}
					/>
					<ActionTile
						hint={home.openFolderHint}
						icon='folder'
						label={home.openFolder}
						onClick={() => void pickFolder()}
					/>
					<ActionTile
						hint={home.agentsHint}
						icon='bot'
						keys={shortcutLabel(keys.toggleAgents)}
						label={home.agents}
						onClick={() => actions.toggleAgents()}
					/>
					<ActionTile
						hint={home.searchHint}
						icon='search'
						keys={shortcutLabel(keys.quickOpen)}
						label={home.search}
						onClick={() => actions.search()}
					/>
				</div>

				{shells.length > 1 && (
					<div className={styles.shells}>
						<span className={styles.shellsLabel}>
							{home.shells}
						</span>
						{shells.map((shell) => (
							<Button
								key={shell.id}
								onClick={() => actions.newTab(shell)}
								size='sm'
								variant='outlined'
							>
								<span className={styles.shell}>
									<ProfileIcon profile={shell} size={16} />
									{shell.label}
								</span>
							</Button>
						))}
					</div>
				)}

				<div className={styles.lists}>
					<HomeList
						empty={home.noFolders}
						isEmpty={folders.length === 0}
						title={home.recentFolders}
					>
						{folders.map((folder) => (
							<li className={styles.row} key={folder}>
								<button
									className={styles.rowMain}
									onClick={() => openFolder(folder)}
									title={folder}
									type='button'
								>
									<Icon name='folder' size='sm' />
									<span className={styles.rowText}>
										<span className={styles.rowName}>
											{folderName(folder)}
										</span>
										<span className={styles.rowHint}>
											{folder}
										</span>
									</span>
								</button>
								<Button
									className={styles.rowAction}
									icon='close'
									iconOnly
									onClick={() => forgetFolder(folder)}
									size='sm'
									variant='ghost'
								>
									{home.forget(folderName(folder) ?? folder)}
								</Button>
							</li>
						))}
					</HomeList>

					<HomeList
						empty={
							provider
								? texts.agents.noHarnesses
								: texts.agents.noProvider
						}
						isEmpty={listed.length === 0}
						title={home.agents}
					>
						{listed.map((harness) => (
							<li className={styles.row} key={harness.id}>
								<button
									className={styles.rowMain}
									disabled={!canOpen}
									onClick={() => void startAgent({ harness })}
									title={harness.path}
									type='button'
								>
									<HarnessMark harness={harness} size={32} />
									<span className={styles.rowText}>
										<span className={styles.rowName}>
											{harness.name}
										</span>
										<span className={styles.rowHint}>
											{harness.description ||
												harness.path}
										</span>
									</span>
									<span className={styles.rowGo}>
										<Icon name='play' size='sm' />
										{home.start}
									</span>
								</button>
							</li>
						))}
					</HomeList>

					<HomeList
						action={
							tasks.length > 0 && (
								<Button
									onClick={() => openRuns(true)}
									size='sm'
									variant='ghost'
								>
									{home.runs}
								</Button>
							)
						}
						empty={home.noTasks}
						isEmpty={tasks.length === 0}
						title={home.tasks}
					>
						{tasks.slice(0, LISTED).map((task) => {
							const seen = schedule?.tasks.find(
								({ id }) => id === task.id,
							);

							return (
								<li className={styles.row} key={task.id}>
									<button
										className={styles.rowMain}
										onClick={() => openRuns(true)}
										type='button'
									>
										<Icon
											name={
												seen?.running
													? 'loader'
													: 'clock'
											}
											size='sm'
										/>
										<span className={styles.rowText}>
											<span className={styles.rowName}>
												{task.name}
											</span>
											<span className={styles.rowHint}>
												{stateOf(task, seen)}
											</span>
										</span>
										{seen?.running && (
											<Badge tone='info'>
												{home.taskRunning}
											</Badge>
										)}
									</button>
								</li>
							);
						})}
					</HomeList>
				</div>
			</div>
		</div>
	);
};
