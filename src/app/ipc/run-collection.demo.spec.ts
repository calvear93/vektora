import { beforeEach, describe, expect, test, vi } from 'vitest';
import { type CollectionEvent, type CollectionRun } from './ipc.model.ts';
import { createDemoSecrets } from './secrets.demo.ts';

const TEXT = `@id = 0
### One
GET https://api.example.com/{{id}}

### Gone
GET https://api.example.com/missing
`;

const RUN: CollectionRun = {
	id: 'r',
	files: [{ name: 'a.http', path: '/x/a.http', text: TEXT, trusted: false }],
	name: 'x',
	pauseMs: 0,
	repeat: 1,
	requests: [],
	root: '/x',
	stopOnFailure: false,
};

const start = (change: Partial<CollectionRun> = {}) => {
	const { collections } = createDemoSecrets(() => ({
		activeEnvironment: 'dev',
		environments: [],
		variables: {},
	}));
	const events: CollectionEvent[] = [];
	const report = collections.run({ ...RUN, ...change }, (event) =>
		events.push(event),
	);

	return { collections, events, report };
};

describe('the preview runs a collection as the core does', () => {
	beforeEach(() => {
		vi.useFakeTimers({ advanceTimeDelta: 100, shouldAdvanceTime: true });

		return () => vi.useRealTimers();
	});

	test('each repetition, each row and each request, told as they go', async () => {
		const { events, report } = start({
			data: { name: 'd.csv', text: 'id\n7\n8\n' },
			repeat: 2,
		});
		const { failed, passed, results, total } = await report;

		expect({ failed, passed, total }).toStrictEqual({
			failed: 4,
			passed: 4,
			total: 8,
		});
		expect(results.slice(0, 3).map(({ url }) => url)).toStrictEqual([
			'https://api.example.com/7',
			'https://api.example.com/missing',
			'https://api.example.com/8',
		]);
		expect(events.map(({ kind }) => kind).slice(0, 4)).toStrictEqual([
			'started',
			'running',
			'finished',
			'running',
		]);
	});

	test('it stops at the first that fails, or when it is asked to', async () => {
		const stopped = start({ repeat: 2, stopOnFailure: true });
		const cancelled = start();

		await cancelled.collections.cancel('r');

		await expect(stopped.report).resolves.toMatchObject({
			end: 'stopped',
			total: 4,
		});
		await expect(cancelled.report).resolves.toMatchObject({
			end: 'cancelled',
			results: [],
		});
	});

	test('only what failed goes again', async () => {
		const first = await start().report;
		const only = first.results.filter(
			({ outcome }) => outcome === 'failed',
		);
		const { results } = await start({ only }).report;

		expect(results.map(({ name }) => name)).toStrictEqual(['Gone']);
	});

	test('a file with scripts that nobody trusts is not run', async () => {
		const text = `${TEXT}\n> {%\npm.test('x', () => {});\n%}\n`;

		await expect(
			start({ files: [{ ...RUN.files[0]!, text }] }).report,
		).rejects.toThrow('not trusted: a.http');
	});
});
