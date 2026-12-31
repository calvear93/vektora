import { createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createBrowserIpc } from '../../../ipc/ipc.browser.ts';
import { type HttpStep } from '../../../ipc/ipc.model.ts';
import { setIpc } from '../../../ipc/ipc.ts';
import {
	httpViewOf,
	httpViewsAtom,
	keepHttpViewsAtom,
	runRequestAtom,
	stopRequestAtom,
} from './http.store.ts';

const TEXT = 'GET https://example.com/a\n\n###\n\nGET https://example.com/b\n';
const STEPS = [{ name: 'b' }] as HttpStep[];

describe('a request that is sent', () => {
	const bridge = createBrowserIpc();
	const run = vi.spyOn(bridge.http, 'run');
	const cancel = vi.spyOn(bridge.http, 'cancel');
	let answer: {
		fail: (error: Error) => void;
		give: (steps: HttpStep[]) => void;
	};

	beforeEach(() => {
		setIpc(bridge);
		cancel.mockResolvedValue(undefined);
		run.mockImplementation(
			() =>
				new Promise((resolve, reject) => {
					answer = { fail: reject, give: resolve };
				}),
		);
	});
	afterEach(() => setIpc());

	const send = (store: ReturnType<typeof createStore>, index = 1) =>
		store.set(runRequestAtom, {
			index,
			name: 'b',
			paneId: 'a.http',
			path: 'a.http',
			text: TEXT,
		});
	const answers = (
		store: ReturnType<typeof createStore>,
		paneId = 'a.http',
	) => httpViewOf(store.get(httpViewsAtom), paneId).answers;

	test('its answer goes where its request is by then, in the file it is in by then', async () => {
		const store = createStore();
		const sent = send(store);
		const running = answers(store)[1]!;

		// the request before it was taken away, and the file got another name
		for (const [paneId, held] of [
			['a.http', {}],
			['b.http', { 0: running }],
		] as const)
			store.set(httpViewsAtom, { answers: held, paneId });

		answer.give(STEPS);
		await sent;

		expect(answers(store)).toStrictEqual({});
		expect(answers(store, 'b.http')[0]).toMatchObject({
			isRunning: false,
			steps: STEPS,
		});
	});

	test('one whose request is gone leaves nothing', async () => {
		const store = createStore();
		const sent = send(store);

		store.set(httpViewsAtom, { answers: {}, paneId: 'a.http' });
		answer.give(STEPS);
		await sent;

		expect(answers(store)).toStrictEqual({});
	});

	test('stopped by the person, it is not a failure and what it answered before stays', async () => {
		const store = createStore();
		const first = send(store);

		answer.give(STEPS);
		await first;

		const second = send(store);

		await store.set(stopRequestAtom, answers(store)[1]!.id);
		answer.fail(new Error('it was cancelled'));
		await second;

		expect(answers(store)[1]).toMatchObject({
			isRunning: false,
			isStopped: true,
			steps: STEPS,
		});
		expect(answers(store)[1]?.error).toBeUndefined();

		// one that fails by itself says why
		const third = send(store);

		answer.fail(new Error('no route'));
		await third;

		expect(answers(store)[1]).toMatchObject({ error: 'no route' });
		expect(answers(store)[1]?.isStopped).toBeUndefined();
	});

	test('the answers of the files nothing shows are let go', async () => {
		const store = createStore();
		const sent = send(store);

		answer.give(STEPS);
		await sent;
		store.set(httpViewsAtom, { paneId: 'b.http', selected: 1 });

		const before = store.get(httpViewsAtom);

		store.set(keepHttpViewsAtom, new Set(['a.http', 'b.http']));
		expect(store.get(httpViewsAtom)).toBe(before);

		store.set(keepHttpViewsAtom, new Set(['b.http']));
		expect(Object.keys(store.get(httpViewsAtom))).toStrictEqual(['b.http']);
	});
});
