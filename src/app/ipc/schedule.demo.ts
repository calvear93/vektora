import { type Run, type ScheduleBridge, type Task } from './ipc.model.ts';

const HOUR = 3_600_000;

/**
 * The tasks of the browser preview: nothing is scheduled or run for real. A run asked
 * for ends in a moment with an answer made up for it, and the history starts with a
 * few runs to look at.
 *
 * @param tasks - the tasks of the settings, as they are now
 *
 * @returns the bridge
 */
export const createDemoSchedule = (
	tasks: () => readonly Task[],
): ScheduleBridge => {
	const listeners = new Set<() => void>();
	const ago = (hours: number) =>
		new Date(Date.now() - hours * HOUR).toISOString();
	let count = 0;
	let runs: Run[] = [
		{
			id: 'demo-2',
			taskId: 'morning',
			endedAt: ago(2.99),
			startedAt: ago(3),
			status: 'ok',
			summary: 'There are 3 open incidents; none is older than a day.',
			taskName: 'Morning incidents',
			times: 0,
			trigger: 'schedule',
		},
		{
			id: 'demo-1',
			taskId: 'morning',
			endedAt: ago(27),
			startedAt: ago(27),
			status: 'missed',
			summary: '',
			taskName: 'Morning incidents',
			times: 2,
			trigger: 'schedule',
		},
	];
	const tell = () => {
		for (const listener of listeners) listener();
	};

	return {
		runs: () => Promise.resolve(structuredClone(runs)),
		setLanguage: () => Promise.resolve(),
		clear: () => {
			runs = runs.filter(({ status }) => status === 'running');

			return Promise.resolve();
		},
		continue: (runId) => {
			const run = runs.find(({ id }) => id === runId);
			const task = tasks().find(({ id }) => id === run?.taskId);

			return run && task
				? Promise.resolve({
						id: `demo-continued-${runId}`,
						args: ['--resume', 'demo-session'],
						command: 'claude',
						cwd: task.harness,
						env: {},
						panel: null,
						panelError: '',
						mode: '',
						reportsState: false,
						title: task.name,
					})
				: Promise.reject(new Error('the task of this run is gone'));
		},
		info: () =>
			Promise.resolve({
				isLeader: true,
				tasks: tasks().map(({ id, cron, enabled }) => {
					const isRead = cron.trim().split(/\s+/u).length === 5;

					return {
						id,
						next:
							enabled && isRead
								? new Date(Date.now() + HOUR).toISOString()
								: null,
						problem: isRead
							? null
							: 'a schedule has five fields: minute, hour, day of the month, month, day of the week',
						running: runs.some(
							(run) =>
								run.taskId === id && run.status === 'running',
						),
					};
				}),
			}),
		log: (runId) => {
			const run = runs.find(({ id }) => id === runId);

			return run
				? Promise.resolve(
						run.status === 'ok'
							? `Looking at the incidents.\n\n→ Bash: python tools/list.py\n\n${run.summary}`
							: run.summary,
					)
				: Promise.reject(new Error('there is no such run'));
		},
		onChanged: (handler) => {
			listeners.add(handler);

			return Promise.resolve(() => {
				listeners.delete(handler);
			});
		},
		preview: (cron) =>
			cron.trim().split(/\s+/u).length === 5
				? Promise.resolve(
						[1, 2, 3].map((hours) =>
							new Date(Date.now() + hours * HOUR).toISOString(),
						),
					)
				: Promise.reject(
						new Error(
							'a schedule has five fields: minute, hour, day of the month, month, day of the week',
						),
					),
		run: (taskId) => {
			const task = tasks().find(({ id }) => id === taskId);

			if (!task)
				return Promise.reject(new Error('there is no such task'));

			count += 1;

			const run: Run = {
				id: `demo-run-${count}`,
				taskId,
				endedAt: null,
				startedAt: new Date().toISOString(),
				status: 'running',
				summary: '',
				taskName: task.name,
				times: 0,
				trigger: 'manual',
			};

			runs = [run, ...runs];
			setTimeout(() => {
				runs = runs.map((held) =>
					held.id === run.id && held.status === 'running'
						? {
								...held,
								endedAt: new Date().toISOString(),
								status: 'ok',
								summary: `Told «${task.prompt}»: nothing to report.`,
							}
						: held,
				);
				tell();
			}, 600);
			tell();

			return Promise.resolve(run);
		},
		stop: (runId) => {
			const run = runs.find(({ id }) => id === runId);

			if (run?.status !== 'running') return Promise.resolve(false);

			runs = runs.map((held) =>
				held.id === runId
					? {
							...held,
							endedAt: new Date().toISOString(),
							status: 'stopped',
						}
					: held,
			);
			tell();

			return Promise.resolve(true);
		},
	};
};
