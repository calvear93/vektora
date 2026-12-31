import { createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { type Ask } from '../../../ipc/ipc.model.ts';
import { workspaceAtom } from '../../workspace/workspace.store.ts';
import { countChanges } from './ask.model.ts';
import { allAsksAtom, answerAskAtom, asksAtom } from './asks.store.ts';

vi.mock('../../../ipc/ipc.ts', () => ({
	ipc: () => ({ asks: { answer: () => Promise.resolve(true) } }),
}));

const ask = (id: string, tool: string, input: Ask['input']): Ask => ({
	id,
	paneId: 'p',
	agent: '',
	cwd: '',
	input,
	since: 0,
	suggestions: [],
	tool,
});
const permission = ask('permission', 'Write', {
	content: 'x',
	file_path: String.raw`D:\api\New.ts`,
});
const differences = ask('differences', 'vektora:proposal', {
	after: 'x',
	before: '',
	path: 'D:/api/new.ts',
});

const opened = (...asks: Ask[]) => {
	const store = createStore();

	store.set(workspaceAtom, {
		activeTabId: 't',
		tabs: [
			{
				activePaneId: 'p',
				id: 't',
				panes: [
					{
						id: 'p',
						kind: 'terminal',
						launch: { args: [], command: '' },
						title: '',
					},
				],
			},
		],
	} as never);
	store.set(allAsksAtom, asks);

	return store;
};
const idsOf = (store: ReturnType<typeof createStore>) =>
	store.get(allAsksAtom).map(({ id }) => id);

describe('an edit, asked as a permission and as its differences', () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['performance'] });
		vi.advanceTimersByTime(100_000);
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	test('waits for the person once, in whatever order they come', () => {
		for (const asks of [
			[permission, differences],
			[differences, permission],
		])
			expect(opened(...asks).get(asksAtom)).toStrictEqual([permission]);

		// with no permission to answer, its differences are what waits
		expect(opened(differences).get(asksAtom)).toStrictEqual([differences]);
	});

	test('is over with either of its answers', async () => {
		for (const id of ['permission', 'differences']) {
			const store = opened(permission, differences);

			vi.advanceTimersByTime(1000);
			await store.set(answerAskAtom, { id, answer: { kind: 'allow' } });
			expect(idsOf(store)).toStrictEqual([]);
		}
	});

	test('its differences left alone, its card goes on waiting', async () => {
		const store = opened(permission, differences);

		await store.set(answerAskAtom, {
			id: 'differences',
			answer: { kind: 'release' },
		});
		expect(idsOf(store)).toStrictEqual(['permission']);
	});

	test('its lines are counted as the file changes', () => {
		const write = (content: string) => ask('w', 'Write', { content });

		expect(countChanges(write('a\nb\n'))).toEqual({ added: 2, removed: 0 });
		// over a file that was there, only what is another line counts
		expect(
			countChanges(write(''), {
				after: 'a\r\nB\r\nc\r\n',
				before: 'a\r\nb\r\nc\r\n',
			}),
		).toEqual({ added: 1, removed: 1 });
	});
});
