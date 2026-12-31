import { createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createBrowserIpc } from '../../ipc/ipc.browser.ts';
import { type FileEntry } from '../../ipc/ipc.model.ts';
import { setIpc } from '../../ipc/ipc.ts';
import {
	filesViewAtom,
	pinnedRootAtom,
	refreshFilesAtom,
	toggleFolderAtom,
} from './files.store.ts';

const entry = (path: string, kind: 'dir' | 'file'): FileEntry => ({
	hidden: false,
	kind,
	modified: 0,
	name: path.slice(path.lastIndexOf('/') + 1),
	path,
	size: 0,
});

describe('the tree of files, read again', () => {
	const bridge = createBrowserIpc();
	const list = vi.spyOn(bridge.files, 'list');
	/** The readings of the root that wait, to be answered in any order. */
	let waiting: Array<(entries: FileEntry[]) => void> = [];

	beforeEach(() => {
		waiting = [];
		setIpc(bridge);
		list.mockImplementation((folder) =>
			folder === '/repo'
				? new Promise((resolve) => waiting.push(resolve))
				: Promise.resolve([entry(`${folder}/a.ts`, 'file')]),
		);
	});
	afterEach(() => setIpc());

	const ROOT = [entry('/repo/src', 'dir')];

	test('a folder opened while the tree is read keeps what it holds', async () => {
		const store = createStore();

		store.set(pinnedRootAtom, '/repo');

		const first = store.set(refreshFilesAtom);

		await vi.waitFor(() => expect(waiting).toHaveLength(1));
		waiting[0]!(ROOT);
		await first;

		// read again, and a folder is opened before the answer comes
		const second = store.set(refreshFilesAtom);

		await vi.waitFor(() => expect(waiting).toHaveLength(2));
		await store.set(toggleFolderAtom, { path: '/repo/src' });
		waiting[1]!(ROOT);
		await second;

		expect(
			store
				.get(filesViewAtom)
				?.children['/repo/src']?.map(({ name }) => name),
		).toEqual(['a.ts']);
	});

	test('the reading asked last is the one that stays, whichever answers last', async () => {
		const store = createStore();

		store.set(pinnedRootAtom, '/repo');

		const old = store.set(refreshFilesAtom);
		const last = store.set(refreshFilesAtom);

		await vi.waitFor(() => expect(waiting).toHaveLength(2));
		waiting[1]!(ROOT);
		await last;
		waiting[0]!([]);
		await old;

		expect(store.get(filesViewAtom)?.children['/repo']).toEqual(ROOT);
	});
});
