import { createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createBrowserIpc } from '../../ipc/ipc.browser.ts';
import { setIpc } from '../../ipc/ipc.ts';
import { documentsAtom, loadDocumentAtom } from './documents.store.ts';

describe('a document that is read again', () => {
	const bridge = createBrowserIpc();
	const spies = {
		read: vi.spyOn(bridge.files, 'read'),
		readImage: vi.spyOn(bridge.files, 'readImage'),
		stamp: vi.spyOn(bridge.files, 'stamp'),
	};

	beforeEach(() => {
		setIpc(bridge);
		for (const spy of Object.values(spies)) spy.mockClear();
		spies.stamp.mockResolvedValue('1-10');
		spies.readImage.mockResolvedValue('data:image/png;base64,AAAA');
	});
	afterEach(() => setIpc());

	test('a picture that did not change on the disk is not brought again', async () => {
		const store = createStore();
		const load = () =>
			store.set(loadDocumentAtom, { paneId: 'one', path: '/a/shot.png' });

		await load();
		await load();

		expect(spies.readImage).toHaveBeenCalledTimes(1);
		expect(store.get(documentsAtom).one).toMatchObject({
			stamp: '1-10',
			status: 'image',
		});

		// written again: it is another one
		spies.stamp.mockResolvedValue('2-12');
		await load();

		expect(spies.readImage).toHaveBeenCalledTimes(2);
	});

	test('one that comes late does not take the place of the file gone to meanwhile', async () => {
		const store = createStore();
		let arrive: (image: string) => void = () => undefined;

		spies.readImage.mockReturnValue(
			new Promise((resolve) => {
				arrive = resolve;
			}),
		);

		const slow = store.set(loadDocumentAtom, {
			paneId: 'one',
			path: '/a/large.pdf',
		});

		await store.set(loadDocumentAtom, {
			paneId: 'one',
			path: '~/projects/api/README.md',
		});
		arrive('data:application/pdf;base64,AAAA');
		await slow;

		expect(store.get(documentsAtom).one).toMatchObject({
			path: '~/projects/api/README.md',
			status: 'ready',
		});
	});

	test('a text that did not change is not read again', async () => {
		const store = createStore();
		const load = () =>
			store.set(loadDocumentAtom, {
				paneId: 'one',
				path: '~/projects/api/README.md',
			});

		spies.stamp.mockRestore();
		await load();
		await load();

		expect(spies.read).toHaveBeenCalledTimes(1);
	});
});
