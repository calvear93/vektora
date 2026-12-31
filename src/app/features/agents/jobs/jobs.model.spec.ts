import { describe, expect, test } from 'vitest';
import { type AgentJobTold } from '../../../ipc/ipc.model.ts';
import { jobGroups, jobsAfter, jobTime } from './jobs.model.ts';

const told = (id: string): AgentJobTold => ({
	id,
	command: `run ${id}`,
	kind: 'shell',
	text: id,
});

describe('what an agent has in the background', () => {
	// tests
	test('one that starts runs until it is told that it ended', () => {
		const one = jobsAfter([], { event: 'started', job: told('a') }, 1000);

		expect(one).toStrictEqual([{ ...told('a'), startedAt: 1000 }]);
		// told again, it is the same one
		expect(jobsAfter(one, { event: 'started', job: told('a') }, 2000)).toBe(one);

		const over = jobsAfter(one, { event: 'ended', id: 'a' }, 5000);

		expect(over[0].endedAt).toBe(5000);
		expect(jobsAfter(over, { event: 'ended', id: 'a' }, 9000)).toBe(over);
	});

	test('at the end of a turn, one that is not said to go on has ended', () => {
		const two = ['a', 'b'].reduce(
			(jobs, id) => jobsAfter(jobs, { event: 'started', job: told(id) }, 1),
			[] as ReturnType<typeof jobsAfter>,
		);
		const left = jobsAfter(
			two,
			{ event: 'left', jobs: [told('b'), told('c')] },
			9,
		);
		const { ended, running } = jobGroups(left);

		expect(ended.map(({ id }) => id)).toStrictEqual(['a']);
		expect(running.map(({ id }) => id)).toStrictEqual(['c', 'b']);
		// what was known of it stays
		expect(left[1]).toBe(two[1]);
	});

	test('only the last ones that ended are kept', () => {
		let jobs: ReturnType<typeof jobsAfter> = [];

		for (let at = 0; at < 60; at++) {
			jobs = jobsAfter(jobs, { event: 'started', job: told(`${at}`) }, at);
			if (at > 0)
				jobs = jobsAfter(jobs, { event: 'ended', id: `${at}` }, at);
		}

		expect(jobGroups(jobs).ended.length).toBeLessThanOrEqual(31);
		expect(jobGroups(jobs).running.map(({ id }) => id)).toStrictEqual(['0']);
	});

	test('how long it ran is said as a clock does', () => {
		const job = { ...told('a'), startedAt: 0 };

		expect(jobTime(job, 42_000)).toBe('0:42');
		expect(jobTime({ ...job, endedAt: 3_725_000 }, 9e9)).toBe('1:02:05');
	});
});
