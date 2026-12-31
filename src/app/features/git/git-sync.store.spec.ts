import { createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createBrowserIpc } from '../../ipc/ipc.browser.ts';
import { setIpc } from '../../ipc/ipc.ts';
import { openPaneAtom } from '../workspace/workspace.store.ts';
import { forgetGitStatus } from './git-status.ts';
import { gitSyncAtom } from './git-sync.store.ts';
import { type GitStatus } from './git.model.ts';
import { gitViewAtom } from './git.store.ts';

describe('gitSyncAtom', () => {
	const bridge = createBrowserIpc();
	const act = vi.spyOn(bridge.git, 'act');
	const push = vi.spyOn(bridge.git, 'push');
	const read = vi.spyOn(bridge.git, 'status');
	const askHow = vi.fn();

	/** Syncs a repository that is, once fetched, so far from its remote. */
	const sync = async (ahead: number, behind: number) => {
		const store = createStore();
		const status = {
			...((await bridge.git.status('/api')) as GitStatus),
			ahead,
			behind,
			root: '/api',
		};

		read.mockResolvedValue(status);
		store.set(openPaneAtom, {
			id: 'one',
			kind: 'terminal',
			launch: { args: [], command: 'sh', cwd: '/api/src', env: {} },
			title: 'sh',
		});
		store.set(gitViewAtom, { dir: '/api/src', status });

		return store.set(gitSyncAtom, { askHow, done: 'Synced' });
	};

	beforeEach(() => {
		forgetGitStatus();
		setIpc(bridge);
		act.mockReset().mockResolvedValue(undefined as never);
		push.mockReset().mockResolvedValue(undefined as never);
		askHow.mockReset();
	});
	afterEach(() => setIpc());

	test('brings and then sends, joined as the person says', async () => {
		askHow.mockResolvedValue('rebase');

		expect(await sync(1, 2)).toBe(true);
		expect(act.mock.calls).toEqual([
			['/api', { kind: 'fetch' }],
			['/api', { how: 'rebase', kind: 'integrate' }],
		]);
		expect(push).toHaveBeenCalledExactlyOnceWith('/api');
		expect(act.mock.invocationCallOrder[1]).toBeLessThan(
			push.mock.invocationCallOrder[0]!,
		);
	});

	test('asks nothing when only one side has news', async () => {
		expect(await sync(0, 2)).toBe(true);
		expect(act).toHaveBeenLastCalledWith('/api', {
			how: 'ff',
			kind: 'integrate',
		});
		expect(push).not.toHaveBeenCalled();
		expect(askHow).not.toHaveBeenCalled();
	});

	test('sends nothing when it could not be brought, or the person leaves it', async () => {
		askHow.mockResolvedValue(undefined);
		expect(await sync(1, 2)).toBe(false);
		expect(push).not.toHaveBeenCalled();

		askHow.mockResolvedValue('merge');
		act.mockResolvedValueOnce(undefined as never).mockRejectedValueOnce(
			new Error('CONFLICT'),
		);
		expect(await sync(1, 2)).toBe(false);
		expect(push).not.toHaveBeenCalled();
	});
});
