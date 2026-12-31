import {
	type AgentWorker,
	type AgentWorkerNews,
	type SubagentAlerts,
} from '../../ipc/ipc.model.ts';

/*
 * The agents an agent starts to do a part of its work. One of them that ends is not the
 * agent being done: the person is told of each in its own way.
 */

/** A subagent that ended, and what the person is told of it. */
export interface EndedWorker {
	/** The agent that started it. */
	agentId: string;
	kind: string;
	/** How many go on working. */
	left: number;
	/** What it was started for. */
	purpose: string;
	/** What it said as it ended. */
	said: string;
}

const isSame = (one: AgentWorker | undefined, other: AgentWorker) =>
	one?.id === other.id && one.kind === other.kind && one.text === other.text;

/**
 * The subagents at work after some news.
 *
 * @param workers - the ones at work before
 * @param news - what happened
 *
 * @returns the ones at work now; the same list when nothing changed
 */
export const workersAfter = (
	workers: readonly AgentWorker[],
	news: AgentWorkerNews,
): readonly AgentWorker[] => {
	if (news.event === 'left') {
		const isKnown =
			news.workers.length === workers.length &&
			news.workers.every((worker, at) => isSame(workers[at], worker));

		return isKnown ? workers : news.workers;
	}

	const { event, worker } = news;
	const known = workers.find(({ id }) => id === worker.id);

	if (event === 'ended')
		return known ? workers.filter((one) => one !== known) : workers;

	const now = {
		id: worker.id,
		kind: worker.kind || (known?.kind ?? ''),
		text: worker.text || (known?.text ?? ''),
	};

	// one that is not known and only used a tool ended a moment ago
	if (!known) return event === 'busy' ? workers : [...workers, now];

	return isSame(known, now)
		? workers
		: workers.map((one) => (one === known ? now : one));
};

/**
 * What is told of a subagent that ended.
 *
 * @param agentId - the agent that started it
 * @param before - the subagents at work before it ended
 * @param after - the ones at work now
 * @param worker - the one that ended, with what it said
 *
 * @returns what is told
 */
export const endedWorker = (
	agentId: string,
	before: readonly AgentWorker[],
	after: readonly AgentWorker[],
	worker: AgentWorker,
): EndedWorker => ({
	agentId,
	kind: worker.kind,
	left: after.length,
	purpose: before.find(({ id }) => id === worker.id)?.text ?? '',
	said: worker.text,
});

/**
 * Reads how the person wants to be told of subagents, trusting nothing of it.
 *
 * @param value - what the settings say
 *
 * @returns the way; listed and nothing more when it says none
 */
export const subagentAlertsOf = (value: unknown): SubagentAlerts =>
	value === 'all' || value === 'off' ? value : 'quiet';
