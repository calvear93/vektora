import { type AgentJobNews, type AgentJobTold } from '../../../ipc/ipc.model.ts';

/*
 * What an agent leaves running in the background: commands, subagents. Its tool tells of
 * each as it starts and, at the end of a turn, of the ones that go on: one that is no
 * longer among them has ended.
 */

/** Something in the background of an agent. */
export interface AgentJob extends AgentJobTold {
	startedAt: number;
	/** Nothing while it runs. */
	endedAt?: number;
}

/** How many that ended are kept for each agent. */
const ENDED_MAX = 30;

const isRunning = ({ endedAt }: AgentJob) => endedAt === undefined;

/**
 * The jobs of an agent after some news.
 *
 * @param jobs - the ones there were
 * @param news - what happened
 * @param now - when
 *
 * @returns the jobs, in the order they started; the same list when nothing changed
 */
export const jobsAfter = (
	jobs: readonly AgentJob[],
	news: AgentJobNews,
	now: number,
): readonly AgentJob[] => {
	const ending = (isOver: (job: AgentJob) => boolean) =>
		jobs.some((job) => isRunning(job) && isOver(job))
			? jobs.map((job) =>
					isRunning(job) && isOver(job)
						? { ...job, endedAt: now }
						: job,
				)
			: jobs;

	if (news.event === 'ended') return ending(({ id }) => id === news.id);

	const told = news.event === 'left' ? news.jobs : [news.job];
	const after =
		news.event === 'left'
			? ending(({ id }) => !told.some((job) => job.id === id))
			: jobs;
	const added = told
		.filter(({ id }) => !after.some((job) => job.id === id))
		.map((job): AgentJob => ({ ...job, startedAt: now }));

	if (added.length === 0) return after;

	const all = [...after, ...added];
	const over = all.filter((job) => !isRunning(job));
	const dropped = new Set(over.slice(0, -ENDED_MAX));

	return dropped.size > 0 ? all.filter((job) => !dropped.has(job)) : all;
};

/**
 * The jobs in the order they are looked at: the ones that run, and then the ones that
 * ended, the last ones first.
 *
 * @param jobs - the jobs of an agent
 *
 * @returns the ones that run, and the ones that ended
 */
export const jobGroups = (jobs: readonly AgentJob[]) => ({
	ended: jobs
		.filter((job) => !isRunning(job))
		.toSorted((one, other) => (other.endedAt ?? 0) - (one.endedAt ?? 0)),
	running: jobs.filter((job) => isRunning(job)).toReversed(),
});

/**
 * How long a job has run, or ran.
 *
 * @param job - the job
 * @param now - what time it is
 *
 * @returns as a clock says it: `0:42`, `1:02:05`
 */
export const jobTime = ({ endedAt, startedAt }: AgentJob, now: number) => {
	const seconds = Math.max(0, Math.floor(((endedAt ?? now) - startedAt) / 1000));
	const two = (value: number) => String(value).padStart(2, '0');
	const hours = Math.floor(seconds / 3600);
	const minutes = Math.floor(seconds / 60) % 60;

	return hours > 0
		? `${hours}:${two(minutes)}:${two(seconds % 60)}`
		: `${minutes}:${two(seconds % 60)}`;
};
