import {
	Field,
	FormDialog,
	Input,
	Select,
	Switch,
	Textarea,
	useLocale,
} from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { useEffect, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type Task } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { configAtom } from '../../store/config.store.ts';
import { CLAUDE } from '../agents/agents.model.ts';
import { harnessesAtom } from '../agents/agents.store.ts';
import {
	MAX_TIMEOUT,
	PERMISSION_MODES,
	type PresetId,
	presetOf,
	SCHEDULE_PRESETS,
	taskProblem,
	tidyTask,
} from './tasks.model.ts';
import styles from './TasksSettings.module.css';

export interface TaskDialogProps {
	/** Whether it is kept for the first time. */
	isNew: boolean;
	/** The task to write; none closes the form. */
	task: Task | null;
	onClose: () => void;
	/** Keeps the task; what it throws is shown in the form. */
	onSave: (task: Task) => Promise<void>;
}

/**
 * The form of a task: what an agent is told, where, with which tool, and when.
 *
 * @param props - task dialog props
 *
 * @returns task dialog
 */
export const TaskDialog = ({
	isNew,
	onClose,
	onSave,
	task,
}: TaskDialogProps) => {
	const texts = useAppTexts().tasks;
	const { locale } = useLocale();
	const config = useAtomValue(configAtom);
	const harnesses = useAtomValue(harnessesAtom) ?? [];
	const [draft, setDraft] = useState(task);
	// a schedule written by hand stays one, even when it reads as an offered one
	const [isCustom, setCustom] = useState(
		task ? presetOf(task.cron) === 'custom' : false,
	);
	const [times, setTimes] = useState<string[] | string>([]);
	const cron = draft?.cron ?? '';

	// the next times of the schedule, asked of the core as it is written
	useEffect(() => {
		if (cron.trim() === '') return;

		let isCurrent = true;
		const timer = setTimeout(() => {
			void (async () => {
				try {
					const next = await ipc().schedule.preview(cron);

					if (isCurrent) setTimes(next);
				} catch (error) {
					if (isCurrent)
						setTimes(
							error instanceof Error
								? error.message
								: String(error),
						);
				}
			})();
		}, 250);

		return () => {
			isCurrent = false;
			clearTimeout(timer);
		};
	}, [cron]);

	if (!draft || !config) return null;

	const change = (next: Partial<Task>) => setDraft({ ...draft, ...next });
	const provider = config.providers.find(({ id }) => id === CLAUDE);
	const harness = harnesses.find(({ path }) => path === draft.harness);
	const commands = (harness?.commands ?? []).filter(
		(command) => command.provider === CLAUDE,
	);
	const preset: PresetId = isCustom ? 'custom' : presetOf(draft.cron);
	const when = new Intl.DateTimeFormat(locale, {
		dateStyle: 'medium',
		timeStyle: 'short',
	});

	const submit = async () => {
		const wrong = taskProblem(draft);

		if (wrong) throw new Error(texts.problems[wrong]);

		// the core says whether the schedule can be read
		await ipc().schedule.preview(draft.cron);
		await onSave(tidyTask(draft, provider));
	};

	return (
		<FormDialog
			onOpenChange={(isOpen) => {
				if (!isOpen) onClose();
			}}
			onSubmit={submit}
			open
			title={isNew ? texts.addTitle : texts.editTitle(draft.name)}
		>
			<div className={styles.form}>
				<Field label={texts.name} required>
					<Input
						onChange={(event) =>
							change({ name: event.target.value })
						}
						required
						value={draft.name}
					/>
				</Field>
				<Field hint={texts.harnessHint} label={texts.harness} required>
					<Select
						onChange={(event) =>
							change({ harness: event.target.value })
						}
						options={[
							// a harness that is not found any more is still shown
							...(draft.harness && !harness
								? [
										{
											label: draft.harness,
											value: draft.harness,
										},
									]
								: []),
							...harnesses.map(({ name, path }) => ({
								label: name,
								value: path,
							})),
						]}
						placeholder={texts.choose}
						required
						value={draft.harness}
					/>
				</Field>
				<Field hint={texts.promptHint} label={texts.prompt} required>
					<Textarea
						className={styles.mono}
						data-takes-files
						onChange={(event) =>
							change({ prompt: event.target.value })
						}
						placeholder='/harness-start'
						required
						rows={3}
						spellCheck={false}
						value={draft.prompt}
					/>
				</Field>
				{commands.length > 0 && (
					<Field label={texts.command} optional>
						<Select
							onChange={(event) => {
								if (event.target.value)
									change({
										prompt: `/${event.target.value}`,
									});
							}}
							options={commands.map(({ description, name }) => ({
								value: name,
								label: description
									? `/${name} — ${description}`
									: `/${name}`,
							}))}
							placeholder={texts.commandChoose}
							truncate
							value=''
						/>
					</Field>
				)}
				<Field
					hint={
						typeof times === 'string'
							? times
							: texts.nextTimes(
									times.map((time) =>
										when.format(new Date(time)),
									),
								)
					}
					label={texts.schedule}
					required
				>
					<div className={styles.schedule}>
						<Select
							aria-label={texts.schedule}
							onChange={(event) => {
								const chosen = SCHEDULE_PRESETS.find(
									({ id }) => id === event.target.value,
								);

								setCustom(!chosen);
								if (chosen) change({ cron: chosen.cron });
							}}
							options={[
								...SCHEDULE_PRESETS.map(({ id }) => ({
									label: texts.presets[id],
									value: id,
								})),
								{
									label: texts.presets.custom,
									value: 'custom',
								},
							]}
							value={preset}
						/>
						{preset === 'custom' && (
							<Input
								aria-label={texts.cron}
								className={styles.mono}
								onChange={(event) =>
									change({ cron: event.target.value })
								}
								placeholder='0 9 * * 1-5'
								spellCheck={false}
								value={draft.cron}
							/>
						)}
					</div>
				</Field>
				{preset === 'custom' && (
					<p className={styles.note}>{texts.cronHint}</p>
				)}
				<Field
					hint={
						provider && provider.permissionArgs.length === 0
							? texts.permissionNone
							: texts.permissionHint
					}
					label={texts.permission}
				>
					<Select
						disabled={
							!provider || provider.permissionArgs.length === 0
						}
						onChange={(event) =>
							change({ permissionMode: event.target.value })
						}
						options={PERMISSION_MODES.map((mode) => ({
							value: mode,
							label: texts.permissions[
								mode === '' ? 'harness' : mode
							],
						}))}
						value={draft.permissionMode}
					/>
				</Field>
				<Field hint={texts.environmentHint} label={texts.environment}>
					<Select
						onChange={(event) =>
							change({ environment: event.target.value })
						}
						options={[
							{ label: texts.environmentInUse, value: '' },
							...config.http.environments.map(({ name }) => ({
								label: name,
								value: name,
							})),
						]}
						value={draft.environment}
					/>
				</Field>
				<Field hint={texts.timeoutHint} label={texts.timeout} required>
					<Input
						max={MAX_TIMEOUT}
						min={1}
						onChange={(event) =>
							change({
								timeoutMinutes: Number(event.target.value),
							})
						}
						required
						type='number'
						value={draft.timeoutMinutes}
					/>
				</Field>
				<Switch
					checked={draft.notify}
					description={texts.notifyHint}
					onChange={(event) =>
						change({ notify: event.target.checked })
					}
				>
					{texts.notify}
				</Switch>
			</div>
		</FormDialog>
	);
};
