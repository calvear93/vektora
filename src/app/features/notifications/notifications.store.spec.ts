import { createStore } from 'jotai';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
	clearNoticesAtom,
	followTabsAtom,
	noticesAtom,
	pendingNoticesAtom,
	pushNoticeAtom,
	seeNoticesAtom,
} from './notifications.store.ts';

const KEY = 'vektora.notices';
const kept = () => JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown[];

describe('the notices kept', () => {
	beforeEach(() => localStorage.clear());

	test('two windows write without losing what the other one did', () => {
		const [one, other] = [createStore(), createStore()];

		// each one reads before the other writes
		one.get(noticesAtom);
		other.get(noticesAtom);
		one.set(pushNoticeAtom, { tabId: 'a', title: 'A', tone: 'info' });
		other.set(pushNoticeAtom, { tabId: 'b', title: 'B', tone: 'info' });

		expect(kept()).toHaveLength(2);
	});

	test('a run told by two windows is there once', () => {
		for (const store of [createStore(), createStore()])
			store.set(pushNoticeAtom, {
				runId: 'r',
				title: 'Nightly',
				tone: 'success',
			});

		expect(kept()).toHaveLength(1);
	});

	test('what was seen leaves what waits, and only it is cleared', () => {
		const store = createStore();

		for (const id of ['a', 'b'])
			store.set(pushNoticeAtom, {
				tabId: id,
				title: id.toUpperCase(),
				tone: 'info',
			});
		store.set(seeNoticesAtom, ({ tabId }) => tabId === 'a');

		expect(
			store.get(pendingNoticesAtom).map(({ title }) => title),
		).toStrictEqual(['B']);

		store.set(clearNoticesAtom);

		expect(store.get(noticesAtom).map(({ title }) => title)).toStrictEqual([
			'B',
		]);
	});

	test('nothing is written when nothing changes', () => {
		const store = createStore();

		store.set(pushNoticeAtom, { tabId: 'a', title: 'A', tone: 'info' });

		const before = localStorage.getItem(KEY);
		const write = vi.spyOn(Storage.prototype, 'setItem');

		store.set(seeNoticesAtom, () => false);
		store.set(followTabsAtom, new Map());

		expect(write).not.toHaveBeenCalled();
		expect(localStorage.getItem(KEY)).toBe(before);

		write.mockRestore();
	});

	test('a damaged one is none, and is written over', () => {
		localStorage.setItem(KEY, '{not json');

		const store = createStore();

		store.set(pushNoticeAtom, { title: 'A', tone: 'info' });

		expect(kept()).toHaveLength(1);
	});
});
