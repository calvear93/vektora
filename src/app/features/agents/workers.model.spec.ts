import { describe, expect, test } from 'vitest';
import { type AgentWorker } from '../../ipc/ipc.model.ts';
import {
	endedWorker,
	subagentAlertsOf,
	workersAfter,
} from './workers.model.ts';

const worker = (id: string, text = '', kind = 'Explore'): AgentWorker => ({
	id,
	kind,
	text,
});

describe(workersAfter, () => {
	test('one that starts is at work until it ends', () => {
		const one = workersAfter([], { event: 'started', worker: worker('a') });

		expect(one).toStrictEqual([worker('a')]);
		expect(
			workersAfter(one, { event: 'ended', worker: worker('a', 'Done') }),
		).toStrictEqual([]);
	});

	test('what it is for is added when it is known, and stays', () => {
		const known = workersAfter([worker('a')], {
			event: 'known',
			worker: worker('a', 'Look'),
		});

		expect(known).toStrictEqual([worker('a', 'Look')]);
		// a tool it uses says nothing of it
		expect(
			workersAfter(known, { event: 'busy', worker: worker('a') }),
		).toBe(known);
	});

	test('a tool that is told late does not bring back one that ended', () => {
		expect(
			workersAfter([], { event: 'busy', worker: worker('a') }),
		).toStrictEqual([]);
	});

	test('the ones left as a turn ends are the ones there are', () => {
		const before = [worker('a'), worker('b')];

		expect(
			workersAfter(before, { event: 'left', workers: [worker('b')] }),
		).toStrictEqual([worker('b')]);
		expect(
			workersAfter(before, {
				event: 'left',
				workers: [worker('a'), worker('b')],
			}),
		).toBe(before);
	});
});

test('one that ends is told with what it was for and how many go on', () => {
	const before = [worker('a', 'Look'), worker('b')];

	expect(
		endedWorker('agent', before, [worker('b')], worker('a', 'Found')),
	).toStrictEqual({
		agentId: 'agent',
		kind: 'Explore',
		left: 1,
		purpose: 'Look',
		said: 'Found',
	});
});

test('a setting that says nothing known lists them', () => {
	expect(
		[undefined, 'loud', 'off', 'all'].map(subagentAlertsOf),
	).toStrictEqual(['quiet', 'quiet', 'off', 'all']);
});
