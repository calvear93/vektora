import {
	Alert,
	Badge,
	Button,
	SettingsGroup,
	SettingsRow,
	Switch,
	toast,
	useConfirm,
	useLocale,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type Config, type Task } from '../../ipc/ipc.model.ts';
import {
	draftConfigAtom,
	configOf,
	isHeldAtom,
	saveDraftAtom,
	updateDraftAtom,
} from '../../store/config.store.ts';
import { isSame } from '../../store/config-draft.model.ts';
import { activeProviderAtom } from '../agents/agents.store.ts';
import { ListPager } from '../lists/ListPager.tsx';
import { usePages } from '../lists/pages.hook.ts';
import { TaskDialog } from './TaskDialog.tsx';
import { newTask, putTask } from './tasks.model.ts';
import { refreshScheduleAtom, scheduleInfoAtom } from './schedule.store.ts';
import { runsOpenAtom, runTaskAtom } from './tasks.store.ts';
import styles from './TasksSettings.module.css';

/**
 * The tasks of the person: what an agent does by itself and when.
 *
 * @returns tasks settings
 */
export const TasksSettings = () => {
	const texts = useAppTexts().tasks;
	const { locale } = useLocale();
	const confirm = useConfirm();
	const config = useAtomValue(draftConfigAtom);
	const info = useAtomValue(scheduleInfoAtom);
	const provider = useAtomValue(activeProviderAtom);
	const updateConfig = useSetAtom(updateDraftAtom);
	const saveConfig = useSetAtom(saveDraftAtom);
	const refresh = useSetAtom(refreshScheduleAtom);
	const runTask = useSetAtom(runTaskAtom);
	const openRuns = useSetAtom(runsOpenAtom);
	const isHeld = useAtomValue(isHeldAtom);
	const applied = useAtomValue(configOf('tasks'))?.tasks ?? [];
	const [editing, setEditing] = useState<Task | null>(null);
	const { items, paging } = usePages(config?.tasks ?? []);

	useEffect(() => {
		void refresh();
	}, [refresh]);

	if (!config) return null;

	const { tasks } = config;
	const when = new Intl.DateTimeFormat(locale, {
		dateStyle: 'medium',
		timeStyle: 'short',
	});
	const change = async (next: (held: Config) => Partial<Config>) => {
		await updateConfig((held) => ({ ...held, ...next(held) }));
		await refresh();
	};
	const isNew =
		editing !== null && !tasks.some(({ id }) => id === editing.id);

	const save = async (task: Task) => {
		// not saved, its dialog stays open with the reason
		await saveConfig((held) => ({
			...held,
			tasks: putTask(held.tasks, task),
		}));
		await refresh();
		setEditing(null);
		if (!isHeld) toast(texts.saved(task.name), { tone: 'success' });
	};

	const remove = async (task: Task) => {
		const isSure = await confirm({
			confirmLabel: texts.remove,
			message: texts.removeMessage,
			title: texts.removeTitle(task.name),
			tone: 'danger',
		});

		if (isSure)
			void change((held) => ({
				tasks: held.tasks.filter(({ id }) => id !== task.id),
			}));
	};

	const runNow = async (task: Task) => {
		const isSure = await confirm({
			confirmLabel: texts.runNow,
			message: texts.runMessage,
			title: texts.runTitle(task.name),
		});

		if (!isSure) return;

		await runTask(task.id);
		openRuns(true);
	};

	const stateOf = (task: Task) => {
		const seen = info?.tasks.find(({ id }) => id === task.id);

		if (seen?.problem) return seen.problem;
		if (!task.enabled) return texts.off;
		if (seen?.next) return texts.nextRun(when.format(new Date(seen.next)));

		return task.cron;
	};

	return (
		<>
			<Alert tone='warning'>{texts.tokens}</Alert>
			{info && !info.isLeader && (
				<Alert tone='info'>{texts.notLeader}</Alert>
			)}
			<SettingsGroup title={texts.title}>
				{tasks.length === 0 && (
					<p className={styles.empty}>{texts.empty}</p>
				)}
				{items.map((task) => {
					const isRunning = info?.tasks.find(
						({ id }) => id === task.id,
					)?.running;

					return (
						<SettingsRow
							hint={stateOf(task)}
							key={task.id}
							label={task.name}
						>
							<span className={styles.actions}>
								{isRunning && (
									<Badge tone='info'>
										{texts.status.running}
									</Badge>
								)}
								<Switch
									aria-label={texts.enabledOf(task.name)}
									checked={task.enabled}
									onChange={(event) =>
										void change((held) => ({
											tasks: putTask(held.tasks, {
												...task,
												enabled: event.target.checked,
											}),
										}))
									}
								/>
								<Button
									aria-label={texts.runOf(task.name)}
									// what runs is the one that is applied
									disabled={
										isRunning ||
										!applied.some((one) =>
											isSame(one, task),
										)
									}
									icon='play'
									onClick={() => void runNow(task)}
									size='sm'
									variant='ghost'
								>
									{texts.runNow}
								</Button>
								<Button
									aria-label={texts.editOf(task.name)}
									icon='edit'
									onClick={() => setEditing(task)}
									size='sm'
									variant='ghost'
								>
									{texts.edit}
								</Button>
								<Button
									aria-label={texts.removeOf(task.name)}
									icon='trash'
									onClick={() => void remove(task)}
									size='sm'
									variant='ghost'
								>
									{texts.remove}
								</Button>
							</span>
						</SettingsRow>
					);
				})}
				<ListPager {...paging} />
			</SettingsGroup>
			<div className={styles.buttons}>
				<Button
					icon='plus'
					onClick={() => setEditing(newTask(crypto.randomUUID()))}
					variant='outlined'
				>
					{texts.add}
				</Button>
				<Button
					icon='history'
					onClick={() => openRuns(true)}
					variant='outlined'
				>
					{texts.history}
				</Button>
			</div>

			<TaskDialog
				isNew={isNew}
				key={editing?.id ?? 'none'}
				onClose={() => setEditing(null)}
				onSave={save}
				task={editing}
			/>
		</>
	);
};
