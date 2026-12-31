import {
	type ProviderProfile,
	type Run,
	type RunStatus,
	type Task,
} from '../../ipc/ipc.model.ts';
import { CLAUDE } from '../agents/agents.model.ts';

/** The schedules offered by name; any other is written as a cron expression. */
export const SCHEDULE_PRESETS = [
	{ id: 'hourly', cron: '0 * * * *' },
	{ id: 'daily', cron: '0 9 * * *' },
	{ id: 'weekdays', cron: '0 9 * * 1-5' },
	{ id: 'weekly', cron: '0 9 * * 1' },
] as const;

export type PresetId = (typeof SCHEDULE_PRESETS)[number]['id'] | 'custom';

/** What a run with no terminal may do without asking; empty for what the harness allows. */
export const PERMISSION_MODES = ['', 'plan', 'acceptEdits'] as const;

/** The longest a run may be given, in minutes: a day. */
export const MAX_TIMEOUT = 24 * 60;

/**
 * The name of a schedule, when it is one of the offered ones.
 *
 * @param cron - the schedule
 *
 * @returns its name, or `custom`
 */
export const presetOf = (cron: string): PresetId =>
	SCHEDULE_PRESETS.find((preset) => preset.cron === cron.trim())?.id ??
	'custom';

/**
 * A task to start from: off, every day at nine, told of when it ends.
 *
 * @param id - what tells it from the others
 *
 * @returns the task
 */
export const newTask = (id: string): Task => ({
	id,
	providerId: CLAUDE,
	cron: '0 9 * * *',
	// each run spends tokens: a task runs once the person turns it on
	enabled: false,
	environment: '',
	harness: '',
	name: '',
	notify: true,
	permissionMode: '',
	prompt: '',
	timeoutMinutes: 30,
});

/** What is wrong with a task as it was written; nothing when it can be kept. */
export type TaskProblem = 'cron' | 'harness' | 'name' | 'prompt' | 'timeout';

/**
 * Says what keeps a task from being kept. Whether its schedule can be read is for the
 * core to say: here it only has to have its five fields.
 *
 * @param task - the task, as written
 *
 * @returns the first problem, or nothing
 */
export const taskProblem = (task: Task): TaskProblem | null => {
	if (task.name.trim() === '') return 'name';
	if (task.harness.trim() === '') return 'harness';
	if (task.prompt.trim() === '') return 'prompt';
	if (task.cron.trim().split(/\s+/u).length !== 5) return 'cron';
	if (
		!Number.isInteger(task.timeoutMinutes) ||
		task.timeoutMinutes < 1 ||
		task.timeoutMinutes > MAX_TIMEOUT
	)
		return 'timeout';

	return null;
};

/**
 * A task as it is kept: its texts without the spaces around them, and no mode of
 * permission for a tool that has none.
 *
 * @param task - the task, as written
 * @param provider - the tool that runs it
 *
 * @returns the task to keep
 */
export const tidyTask = (
	task: Task,
	provider: ProviderProfile | undefined,
): Task => ({
	...task,
	providerId: CLAUDE,
	cron: task.cron.trim().replaceAll(/\s+/gu, ' '),
	harness: task.harness.trim(),
	name: task.name.trim(),
	prompt: task.prompt.trim(),
	permissionMode:
		provider && provider.permissionArgs.length > 0
			? task.permissionMode
			: '',
});

/**
 * Keeps a task: over the one with its id, or as a new one at the end.
 *
 * @param tasks - the tasks there are
 * @param task - the one to keep
 *
 * @returns the tasks with it
 */
export const putTask = (tasks: readonly Task[], task: Task): Task[] =>
	tasks.some(({ id }) => id === task.id)
		? tasks.map((one) => (one.id === task.id ? task : one))
		: [...tasks, task];

/**
 * Whether a run can be gone on with in a terminal: one that started and ended. The
 * step of a flow is not a task: there is none to take its session up from.
 *
 * @param status - how it went
 * @param trigger - what started it
 *
 * @returns whether it left a session to continue
 */
export const canContinue = (status: RunStatus, trigger?: Run['trigger']) =>
	trigger !== 'flow' &&
	(status === 'ok' ||
		status === 'failed' ||
		status === 'stopped' ||
		status === 'timeout');

/**
 * How a run is told, by how it went.
 *
 * @param status - how it went
 *
 * @returns the tone it is shown in
 */
export const runTone = (status: RunStatus) => {
	if (status === 'ok') return 'success';
	if (status === 'failed' || status === 'timeout') return 'danger';
	if (status === 'missed') return 'warning';
	if (status === 'running') return 'info';

	return 'neutral';
};

/**
 * How long a run took.
 *
 * @param run - the run
 *
 * @returns the milliseconds, or nothing for one that has not ended or never started
 */
export const runDuration = (
	run: Pick<Run, 'endedAt' | 'startedAt' | 'status'>,
) => {
	if (!run.endedAt || run.status === 'missed' || run.status === 'skipped')
		return null;

	const took = Date.parse(run.endedAt) - Date.parse(run.startedAt);

	return Number.isFinite(took) && took >= 0 ? took : null;
};

/**
 * A length of time, as a person reads it.
 *
 * @param milliseconds - the length
 *
 * @returns `8 s`, `3 min 05 s`, `1 h 20 min`
 */
export const formatDuration = (milliseconds: number) => {
	const seconds = Math.round(milliseconds / 1000);

	if (seconds < 60) return `${seconds} s`;

	const minutes = Math.floor(seconds / 60);

	if (minutes < 60)
		return `${minutes} min ${String(seconds % 60).padStart(2, '0')} s`;

	return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
};
