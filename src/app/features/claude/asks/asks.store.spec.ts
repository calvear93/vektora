import { createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { type Ask } from '../../../ipc/ipc.model.ts';
import {
	agentActivityAtom,
	agentDetailAtom,
	agentStateAtom,
	claudePanesAtom,
} from '../../agents/agents.store.ts';
import {
	allAsksAtom,
	answerAskAtom,
	answeredThereAtom,
	askedNoMoreAtom,
	foldedAsksAtom,
	screenToldAtom,
} from './asks.store.ts';

const answered: string[] = [];

vi.mock('../../../ipc/ipc.ts', () => ({
	ipc: () => ({
		asks: {
			answer: (id: string) => {
				answered.push(id);

				return Promise.resolve(true);
			},
		},
	}),
}));

const ask = (id: string): Ask => ({
	id,
	paneId: 'p',
	agent: '',
	cwd: '',
	input: { command: id },
	since: 0,
	suggestions: [],
	tool: 'Bash',
});

describe('the answer of the person', () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['performance'] });
		vi.advanceTimersByTime(10_000);
		answered.length = 0;
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	test('the second press of a double one does not answer what comes next', async () => {
		const store = createStore();
		const allow = (id: string) =>
			store.set(answerAskAtom, { id, answer: { kind: 'allow' } });

		store.set(allAsksAtom, [ask('one'), ask('two')]);

		expect(await allow('one')).toBe(true);
		expect(await allow('two')).toBe(false);
		expect(answered).toEqual(['one']);
		expect(store.get(allAsksAtom)).toHaveLength(1);

		vi.advanceTimersByTime(400);

		expect(await allow('two')).toBe(true);
		expect(answered).toEqual(['one', 'two']);
	});

	test('a tool that is allowed is the one it is at, and not one refused', async () => {
		const store = createStore();
		const tell = (state: 'waiting' | 'working', detail: string) =>
			store.set(agentStateAtom, { id: 'p', detail, state });
		const answer = async (kind: 'allow' | 'deny') => {
			// long after any answer of another test
			vi.advanceTimersByTime(60_000);
			tell('working', 'Bash:git');
			store.set(allAsksAtom, [ask('one')]);
			tell('waiting', 'git push');
			await store.set(answerAskAtom, { id: 'one', answer: { kind } });

			return store.get(agentDetailAtom).p;
		};

		await expect(answer('allow')).resolves.toBe('Bash:git');
		await expect(answer('deny')).resolves.toBeUndefined();
	});

	test('a tool that is told after it was asked for is kept too', async () => {
		const store = createStore();
		const tell = (state: 'waiting' | 'working', detail: string) =>
			store.set(agentStateAtom, { id: 'p', detail, state });

		vi.advanceTimersByTime(60_000);
		store.set(allAsksAtom, [ask('one')]);
		tell('waiting', 'ls');
		tell('working', 'Bash:git');
		await store.set(answerAskAtom, {
			id: 'one',
			answer: { kind: 'allow' },
		});

		expect(store.get(agentDetailAtom).p).toBe('Bash:git');
	});

	test('leaving it to the terminal is always taken', async () => {
		const store = createStore();

		store.set(allAsksAtom, [ask('one'), ask('two')]);
		await store.set(answerAskAtom, {
			id: 'one',
			answer: { kind: 'allow' },
		});

		expect(
			await store.set(answerAskAtom, {
				id: 'two',
				answer: { kind: 'release' },
			}),
		).toBe(true);
	});
	test('typing in the terminal folds its own asks, not what the app is asked to do', async () => {
		const store = createStore();
		const ofTheApp = { ...ask('app'), tool: 'vektora:open_file' };

		store.set(allAsksAtom, [ofTheApp, ask('one'), ask('two')]);
		store.set(answeredThereAtom, 'p');

		// it goes on waiting: its card can be come back to
		expect([...store.get(foldedAsksAtom)]).toEqual(['one']);
		expect(store.get(allAsksAtom)).toHaveLength(3);
		expect(answered).toEqual([]);

		// once its screen asks nothing more, that one is let go
		store.set(askedNoMoreAtom, 'p');
		await Promise.resolve();

		expect(answered).toEqual(['one']);
		expect(store.get(allAsksAtom).map(({ id }) => id)).toEqual([
			'app',
			'two',
		]);
	});
	test('a screen that asks nothing lets go of nothing that was not answered there', () => {
		const store = createStore();

		store.set(allAsksAtom, [ask('one')]);
		store.set(askedNoMoreAtom, 'p');

		expect(store.get(allAsksAtom)).toHaveLength(1);
	});

	test('a screen that rests is not believed while something is asked', () => {
		const store = createStore();
		const rest = () =>
			store.set(screenToldAtom, {
				isOpened: true,
				paneId: 'p',
				state: 'idle',
			});

		store.set(claudePanesAtom, new Set(['p']));
		store.set(agentStateAtom, { id: 'p', detail: 'ls', state: 'waiting' });
		store.set(allAsksAtom, [ask('one')]);
		rest();

		expect(store.get(agentActivityAtom).p).toBe('waiting');

		store.set(allAsksAtom, []);
		rest();

		expect(store.get(agentActivityAtom).p).toBe('idle');
	});
});
