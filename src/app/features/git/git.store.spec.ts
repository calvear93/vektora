import { createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createBrowserIpc } from '../../ipc/ipc.browser.ts';
import { setIpc } from '../../ipc/ipc.ts';
import { openPaneAtom } from '../workspace/workspace.store.ts';
import { forgetGitStatus } from './git-status.ts';
import { gitBusyAtom, gitRunAtom } from './git.store.ts';

describe('gitRunAtom', () => {
	const bridge = createBrowserIpc();
	const spies = {
		branches: vi.spyOn(bridge.git, 'branches'),
		stashes: vi.spyOn(bridge.git, 'stashes'),
		status: vi.spyOn(bridge.git, 'status'),
	};
	const opened = () => {
		const store = createStore();

		store.set(openPaneAtom, {
			id: 'one',
			kind: 'terminal',
			launch: { args: [], command: 'sh', cwd: '/api', env: {} },
			title: 'sh',
		});

		return store;
	};

	beforeEach(() => {
		forgetGitStatus();
		setIpc(bridge);
		for (const spy of Object.values(spies)) spy.mockClear();
	});
	afterEach(() => setIpc());

	test('what is asked while git is busy waits for its turn, and is not lost', async () => {
		const store = opened();
		const order: string[] = [];
		const slow = (name: string, wait: number) => async () => {
			order.push(`${name} starts`);
			await new Promise((resolve) => setTimeout(resolve, wait));
			order.push(`${name} ends`);
		};

		const first = store.set(gitRunAtom, {
			run: slow('a', 20),
			scope: 'index',
		});
		const second = store.set(gitRunAtom, {
			run: slow('b', 0),
			scope: 'index',
		});

		expect(store.get(gitBusyAtom)).toBe(true);
		expect(await Promise.all([first, second])).toEqual([true, true]);
		expect(order).toEqual(['a starts', 'a ends', 'b starts', 'b ends']);
		expect(store.get(gitBusyAtom)).toBe(false);
		// the changes are read once for both, and nothing else of the repository
		expect(spies.status).toHaveBeenCalledTimes(1);
		expect(spies.branches).not.toHaveBeenCalled();
		expect(spies.stashes).not.toHaveBeenCalled();
	});

	test('an action that may change anything has branches and what is put aside read again', async () => {
		const store = opened();

		await store.set(gitRunAtom, { run: () => Promise.resolve() });

		expect(spies.branches).toHaveBeenCalledTimes(1);
		expect(spies.stashes).toHaveBeenCalledTimes(1);
	});

	test('one that goes wrong does not stop the next', async () => {
		const store = opened();
		const failed = store.set(gitRunAtom, {
			run: () => Promise.reject(new Error('no')),
		});
		const next = store.set(gitRunAtom, { run: () => Promise.resolve() });

		expect(await Promise.all([failed, next])).toEqual([false, true]);
	});
});
