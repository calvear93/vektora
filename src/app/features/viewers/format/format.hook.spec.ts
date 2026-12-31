import { createStore } from 'jotai';
import { expect, test, vi } from 'vitest';
import {
	openDocumentAtom,
	workspaceAtom,
} from '../../workspace/workspace.store.ts';
import { documentsAtom } from '../documents.store.ts';
import { formatDocumentAtom, settleFormatAtom } from './format.hook.ts';

const until: { go: () => void } = { go: () => undefined };

vi.mock('./format.model.ts', async (original) => ({
	...(await original<typeof import('./format.model.ts')>()),
	formatText: () =>
		new Promise((resolve) => {
			until.go = () => resolve({ text: '{ "b": 1 }\n' });
		}),
}));

test('who saves waits for what is being formatted, and finds it formatted', async () => {
	const store = createStore();

	store.set(openDocumentAtom, { path: 'D:/x/data.json' });

	const paneId = store.get(workspaceAtom).tabs[0]!.activePaneId;

	store.set(documentsAtom, {
		[paneId]: {
			isEditing: false,
			mode: 'preview',
			path: 'D:/x/data.json',
			saved: '{"b":1}',
			status: 'ready',
			text: '{"b":1}',
		},
	});

	const formatted = store.set(formatDocumentAtom);
	let isSettled = false;
	const settled = store.set(settleFormatAtom).then(() => {
		isSettled = true;
	});

	await Promise.resolve();
	expect(isSettled).toBe(false);

	until.go();
	await settled;
	expect(store.get(documentsAtom)[paneId]?.text).toBe('{ "b": 1 }\n');
	// it was seen only as a page: its text comes beside it, where the change shows
	expect(store.get(documentsAtom)[paneId]?.mode).toBe('split');
	await expect(formatted).resolves.toMatchObject({ kind: 'done' });
	// nothing is being formatted: there is nothing to wait for
	await store.set(settleFormatAtom);
});
