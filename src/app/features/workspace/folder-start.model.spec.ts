import { createStore } from 'jotai';
import { describe, expect, test } from 'vitest';
import { createBrowserConfig } from '../../ipc/ipc.browser.ts';
import { type ShellProfile } from '../../ipc/ipc.model.ts';
import { configAtom } from '../../store/config.store.ts';
import {
	keepStart,
	NO_FOLDER_START,
	startOfFolder,
} from './folder-start.model.ts';
import { openTerminalAtom, workspaceAtom } from './workspace.store.ts';

const shell = (id: string): ShellProfile => ({
	id,
	args: [],
	color: '',
	command: id,
	cwd: '',
	disabled: false,
	env: {},
	icon: '',
	label: id,
});

const storeWith = (start: { account?: string; shell?: string }) => {
	const store = createStore();
	const config = createBrowserConfig();

	store.set(configAtom, {
		...config,
		shells: [shell('one'), shell('two')],
		agents: {
			...config.agents,
			accounts: [
				{ id: 'work', color: 'blue', configDir: '~/w', label: 'Work' },
			],
			starts: { 'D:/api': { ...NO_FOLDER_START, ...start } },
		},
	});

	return store;
};

const opened = (store: ReturnType<typeof createStore>) =>
	store.get(workspaceAtom).tabs.at(-1)!.panes[0];

describe('what a folder starts with', () => {
	// tests
	test('it is of that folder alone, however its path is written', () => {
		const starts = keepStart({}, 'D:\\Api', { model: 'opus' });

		expect(startOfFolder(starts, 'd:/api/').model).toBe('opus');
		expect(startOfFolder(starts, 'D:/api/src')).toEqual(NO_FOLDER_START);

		const both = keepStart(starts, 'd:/api', { effort: 'high' });

		expect(Object.values(both)).toEqual([
			{ ...NO_FOLDER_START, effort: 'high', model: 'opus' },
		]);
		expect(keepStart(both, 'D:/api', { effort: '', model: '' })).toEqual(
			{},
		);
	});

	test('a terminal opens there with its shell and its account', () => {
		const store = storeWith({ account: 'work', shell: 'two' });

		store.set(openTerminalAtom, undefined, 'D:/api');
		expect(opened(store)).toMatchObject({
			launch: { accountId: 'work' },
			profileId: 'two',
		});

		store.set(openTerminalAtom, undefined, 'D:/other');
		expect(opened(store).profileId).not.toBe('two');
		expect(opened(store).launch.accountId).toBeUndefined();
	});

	test('what is asked for by hand wins, the main account too', () => {
		const store = storeWith({ account: 'work', shell: 'two' });

		store.set(openTerminalAtom, shell('one'), 'D:/api', undefined, '');
		expect(opened(store).profileId).toBe('one');
		expect(opened(store).launch.accountId).toBeUndefined();
	});

	test('an account or a shell that is gone is left out', () => {
		const store = storeWith({ account: 'old', shell: 'old' });

		store.set(openTerminalAtom, undefined, 'D:/api');
		expect(opened(store).launch.accountId).toBeUndefined();
		expect(opened(store).kind).toBe('terminal');
	});
});
