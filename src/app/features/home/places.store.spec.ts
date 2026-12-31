import { createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { createBrowserConfig } from '../../ipc/ipc.browser.ts';
import { type ShellProfile } from '../../ipc/ipc.model.ts';
import { configAtom } from '../../store/config.store.ts';
import {
	closePaneAtom,
	dressTabAtom,
	openTerminalAtom,
	styleTabAtom,
	updatePaneAtom,
	workspaceAtom,
} from '../workspace/workspace.store.ts';
import {
	forgetPlaceAtom,
	notePlaceAtom,
	recentPlacesAtom,
} from './places.store.ts';
import { recentFoldersAtom, recentHarnessesAtom } from './recents.store.ts';

const shell = { id: 'sh', args: [], command: 'sh' } as unknown as ShellProfile;

/** Lets what a store asks the core for arrive. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const start = (keepTabLook = false, folderLooks: unknown[] = []) => {
	const store = createStore();
	const config = createBrowserConfig();

	store.set(configAtom, {
		...config,
		folderLooks: folderLooks as typeof config.folderLooks,
		window: { ...config.window, keepTabLook },
	});
	store.set(recentPlacesAtom, []);

	return store;
};

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe('the folders that were worked in', () => {
	test('it starts with what the home view remembers', () => {
		const store = createStore();

		store.set(recentFoldersAtom, ['D:/a', 'D:/b']);
		store.set(recentHarnessesAtom, ['D:/h']);
		// nothing was kept of it yet
		expect(store.get(recentPlacesAtom)).toStrictEqual([
			{ kind: 'terminal', path: 'D:/a' },
			{ kind: 'terminal', path: 'D:/b' },
			{ kind: 'agent', path: 'D:/h' },
		]);
	});

	test('a terminal opened in a folder is noted, and where it is left too', async () => {
		const store = start();
		const id = store.set(openTerminalAtom, shell, 'D:/api')!;

		await settle();
		store.set(updatePaneAtom, { change: { cwd: 'D:/web' }, paneId: id });
		await settle();
		// going through folders notes none of them
		expect(store.get(recentPlacesAtom).map(({ path }) => path)).toEqual([
			'D:/api',
		]);

		store.set(closePaneAtom, id, true);
		await settle();
		expect(store.get(recentPlacesAtom).map(({ path }) => path)).toEqual([
			'D:/web',
			'D:/api',
		]);
	});

	test('the folder of the person and the ones of other machines are not', async () => {
		const store = start();

		await store.set(notePlaceAtom, { kind: 'terminal', path: '~' });
		await store.set(notePlaceAtom, { path: undefined });

		const id = store.set(openTerminalAtom, shell)!;

		store.set(updatePaneAtom, {
			change: { cwd: String.raw`\\server\share` },
			paneId: id,
		});
		store.set(closePaneAtom, id, true);
		await settle();
		expect(store.get(recentPlacesAtom)).toStrictEqual([]);
	});

	test('one is forgotten', async () => {
		const store = start();

		await store.set(notePlaceAtom, { kind: 'agent', path: 'D:/api' });
		store.set(forgetPlaceAtom, 'd:\\api');
		expect(store.get(recentPlacesAtom)).toStrictEqual([]);
	});
});

describe('the look the person gives a tab', () => {
	const open = (store: ReturnType<typeof start>, path: string) => {
		store.set(openTerminalAtom, shell, path);

		return store.get(workspaceAtom).tabs.at(-1)!.id;
	};
	const looks = (store: ReturnType<typeof start>) =>
		store.get(configAtom)!.folderLooks;
	const empty = { avatar: '', color: '', icon: '', name: '' };

	test('is of the tab alone until the settings ask for more', async () => {
		const store = start();
		const tabId = open(store, 'D:/api');

		await store.set(dressTabAtom, { look: { name: 'Api' }, tabId });
		expect(store.get(workspaceAtom).tabs[0].name).toBe('Api');
		expect(looks(store)).toStrictEqual([]);
	});

	test('is kept for its folder, and only what they changed', async () => {
		const store = start(true);
		const tabId = open(store, 'D:/api');

		// what Claude names, or a chance colour, is not of the person
		store.set(styleTabAtom, { look: { color: 'pink', name: 'x' }, tabId });
		expect(looks(store)).toStrictEqual([]);

		await store.set(dressTabAtom, { look: { icon: 'star' }, tabId });
		await store.set(dressTabAtom, { look: { color: 'blue' }, tabId });
		expect(looks(store)).toStrictEqual([
			{ ...empty, color: 'blue', icon: 'star', path: 'D:/api' },
		]);
		// the next one there opens like it
		open(store, 'D:/api/src');
		expect(store.get(workspaceAtom).tabs[1]).toMatchObject({
			color: 'blue',
			icon: 'star',
		});
	});

	test('taken away, its folder is forgotten', async () => {
		const store = start(true);
		const tabId = open(store, 'D:/api');

		await store.set(dressTabAtom, { look: { name: ' Api ' }, tabId });
		expect(looks(store)).toStrictEqual([
			{ ...empty, name: 'Api', path: 'D:/api' },
		]);
		await store.set(dressTabAtom, { look: { name: '' }, tabId });
		expect(looks(store)).toStrictEqual([]);
	});

	test('over the one of a folder over it, what is taken away stays away', async () => {
		const over = { ...empty, color: 'green', path: 'D:/work' };
		const store = start(true, [over]);
		const tabId = open(store, 'D:/work/api');

		await store.set(dressTabAtom, { look: { color: undefined }, tabId });
		open(store, 'D:/work/api');
		expect(store.get(workspaceAtom).tabs[1].color).toBeUndefined();
		expect(looks(store)).toContainEqual(over);
	});

	test('is not kept for a folder that has every other in it', async () => {
		const store = start(true);

		for (const path of ['~', 'D:/', '/'])
			await store.set(dressTabAtom, {
				look: { name: 'one' },
				tabId: open(store, path),
			});
		expect(looks(store)).toStrictEqual([]);
	});
});
