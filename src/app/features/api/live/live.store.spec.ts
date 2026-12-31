import { createStore } from 'jotai';
import { beforeEach, expect, test, vi } from 'vitest';
import {
	type HttpRun,
	type LiveEvent,
	type LiveOpened,
} from '../../../ipc/ipc.model.ts';
import {
	closeLiveAtom,
	livesAtom,
	openLiveAtom,
	tidyLivesAtom,
} from './live.store.ts';

interface Asked {
	answer: (opened: LiveOpened) => void;
	run: HttpRun;
	tell: (events: LiveEvent[]) => void;
}

const asked: Asked[] = [];
const closed: string[] = [];

vi.mock('../../../ipc/ipc.ts', () => ({
	ipc: () => ({
		live: {
			close: (id: string) => {
				closed.push(id);

				return Promise.resolve();
			},
			open: (run: HttpRun, tell: Asked['tell']) =>
				new Promise<LiveOpened>((answer) => {
					asked.push({ answer, run, tell });
				}),
		},
	}),
}));

const OPEN: LiveEvent = { details: [], type: 'open', url: 'ws://a' };
const at = {
	index: 0,
	path: 'C:/a.http',
	tabId: 'tab',
	text: 'WEBSOCKET ws://a',
};

beforeEach(() => {
	asked.length = 0;
	closed.length = 0;
});

test('it opens, and the file that only asks is not said to be trusted', async () => {
	const store = createStore();
	const done = store.set(openLiveAtom, at);

	expect(store.get(livesAtom).tab?.status).toBe('opening');
	expect(asked[0]?.run).toMatchObject({ pane: 'tab', trusted: false });

	asked[0]?.tell([OPEN]);
	asked[0]?.answer({ isOpen: true, steps: [] });
	await done;
	expect(store.get(livesAtom).tab?.status).toBe('open');
});

test('one that closed as it opened stays closed', async () => {
	const store = createStore();
	const done = store.set(openLiveAtom, at);

	asked[0]?.tell([
		OPEN,
		{ by: 'server', code: 'OK', details: [], text: '', type: 'closed' },
	]);
	asked[0]?.answer({ isOpen: true, steps: [] });
	await done;
	expect(store.get(livesAtom).tab).toMatchObject({
		end: { by: 'server' },
		status: 'closed',
	});
	expect(closed).toStrictEqual([]);
});

test('giving up on it is no failure, and it is closed if it opens late', async () => {
	const store = createStore();
	const done = store.set(openLiveAtom, at);
	const id = asked[0]?.run.id;

	await store.set(closeLiveAtom, 'tab');
	asked[0]?.answer({ isOpen: true, steps: [] });
	await done;
	expect(store.get(livesAtom).tab).toMatchObject({
		end: { by: 'you' },
		status: 'closed',
	});
	expect(store.get(livesAtom).tab?.problem).toBeUndefined();
	expect(closed).toStrictEqual([id, id]);
});

test('another takes its place, and what the old one says is not heard', async () => {
	const store = createStore();

	void store.set(openLiveAtom, at);

	const done = store.set(openLiveAtom, at);

	expect(closed).toStrictEqual([asked[0]?.run.id]);
	asked[0]?.tell([OPEN]);
	expect(store.get(livesAtom).tab?.status).toBe('opening');
	asked[1]?.tell([OPEN]);
	asked[1]?.answer({ isOpen: true, steps: [] });
	await done;
	expect(store.get(livesAtom).tab?.id).toBe(asked[1]?.run.id);
});

test('one whose tab is gone is closed and forgotten', () => {
	const store = createStore();

	void store.set(openLiveAtom, at);
	// no tab of the client is open in this workspace
	store.set(tidyLivesAtom);
	expect(closed).toStrictEqual([asked[0]?.run.id]);
	expect(store.get(livesAtom)).toStrictEqual({});
});
