import { createStore } from 'jotai';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { type Ipc } from '../../../ipc/ipc.model.ts';
import { setIpc } from '../../../ipc/ipc.ts';
import { apiFilesAtom } from './api-files.store.ts';
import {
	openPaneAtom,
	workspaceAtom,
} from '../../workspace/workspace.store.ts';
import {
	changeApiFileAtom,
	changeOpenAtom,
	saveApiFileAtom,
} from './api.store.ts';

const PATH = '/work/api/users.http';

/** A core that only writes files, as a spec says it does. */
const coreThatWrites = (write: Ipc['files']['write']) =>
	setIpc({ files: { write } } as unknown as Ipc);

const storeWith = (text: string, saved: string) => {
	const store = createStore();

	store.set(apiFilesAtom, { [PATH]: { saved, status: 'ready', text } });

	return store;
};

describe('saving a file of requests', () => {
	afterEach(() => setIpc());

	test('says the file has it once it is written', async () => {
		const write = vi.fn(() => Promise.resolve(''));

		coreThatWrites(write);

		const store = storeWith('GET https://a.dev', '');

		await expect(store.set(saveApiFileAtom, PATH)).resolves.toBe(true);
		expect(write).toHaveBeenCalledWith(PATH, 'GET https://a.dev');
		expect(store.get(apiFilesAtom)[PATH]?.saved).toBe('GET https://a.dev');
	});

	test('says it does not when it could not be written, so nothing leaves another file for it', async () => {
		coreThatWrites(() => Promise.reject(new Error('read-only')));

		const store = storeWith('GET https://a.dev', '');

		await expect(store.set(saveApiFileAtom, PATH)).resolves.toBe(false);
		expect(store.get(apiFilesAtom)[PATH]?.saved).toBe('');
	});

	test('nothing to write is no failure', async () => {
		const write = vi.fn(() => Promise.resolve(''));

		coreThatWrites(write);

		await expect(
			storeWith('same', 'same').set(saveApiFileAtom, PATH),
		).resolves.toBe(true);
		expect(write).not.toHaveBeenCalled();
	});
});

describe('writing in a request', () => {
	test('a key that changes neither what is open nor whether it is saved leaves the workspace as it was', () => {
		const store = storeWith('### List\nGET https://a.dev', '');

		store.set(openPaneAtom, {
			id: 'client',
			kind: 'http',
			launch: { args: [], command: '', cwd: '/work/api', env: {} },
			title: 'API',
		});
		store.set(changeOpenAtom, {
			change: () => ({
				activeId: 'tab',
				tabs: [
					{
						id: 'tab',
						index: 0,
						kind: 'request',
						name: 'List',
						path: PATH,
					},
				],
			}),
			paneId: 'client',
		});

		const before = store.get(workspaceAtom);

		store.set(changeApiFileAtom, {
			path: PATH,
			text: '### List\nGET https://a.dev/b',
		});

		expect(store.get(apiFilesAtom)[PATH]?.text).toBe(
			'### List\nGET https://a.dev/b',
		);
		// the same one: the tabs, the bars and the session are not told of it
		expect(store.get(workspaceAtom)).toBe(before);
	});
});
