import { createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ipc } from '../../../ipc/ipc.ts';
import { moveTabToWindowAtom } from '../../workspace/tab-transfer.store.ts';
import { workspaceAtom } from '../../workspace/workspace.store.ts';
import {
	connectionsAtom,
	loadConnectionsAtom,
	openQueryAtom,
	tidyRunsAtom,
} from '../data.store.ts';
import {
	type EditAsk,
	editsAtom,
	saveEditsAtom,
	setEditsAtom,
} from './edits.store.ts';
import { NO_EDITS } from './edit.model.ts';

const EDITS = { ...NO_EDITS, removed: [4, 2] };
const ASK: EditAsk = {
	changes: [
		{ before: [], key: [], type: 'delete' },
		{ before: [], key: [], type: 'delete' },
	],
	connectionId: 'shop',
	database: undefined,
	isProduction: false,
	path: [],
	places: [4, 2],
};

describe('the changes of the rows that wait', () => {
	// variables
	let store: ReturnType<typeof createStore>;
	let paneId: string;

	// functions
	const pane = () =>
		store
			.get(workspaceAtom)
			.tabs.flatMap(({ panes }) => panes)
			.find(({ id }) => id === paneId);

	// hooks
	beforeEach(async () => {
		store = createStore();
		await store.set(loadConnectionsAtom);
		paneId = store.set(openQueryAtom, {
			connection: store.get(connectionsAtom)![0]!,
		})!;
		store.set(setEditsAtom, { ask: ASK, edits: EDITS, paneId });
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	// tests
	test('the tab says so while there is one', () => {
		expect(pane()?.isDirty).toBe(true);

		store.set(setEditsAtom, { ask: ASK, edits: NO_EDITS, paneId });
		expect(pane()?.isDirty).toBe(false);
		expect(store.get(editsAtom)).toEqual({});
	});

	test('they are let go once they are saved', async () => {
		const edit = vi
			.spyOn(ipc().data, 'edit')
			.mockResolvedValue({ rows: 2, type: 'saved' });
		const saving = store.set(saveEditsAtom, paneId);

		// asked twice, it is saved once
		await expect(store.set(saveEditsAtom, paneId)).resolves.toBe(false);
		await expect(saving).resolves.toBe(true);
		expect(edit).toHaveBeenCalledOnce();
		expect(store.get(editsAtom)).toEqual({});
		expect(pane()?.isDirty).toBe(false);
	});

	test('one that is refused stays, and says its row', async () => {
		const error = {
			code: 'rowChanged',
			kind: 'refused',
			message: '',
		} as const;

		vi.spyOn(ipc().data, 'edit').mockResolvedValue({
			at: 1,
			error,
			type: 'failed',
		});
		await expect(store.set(saveEditsAtom, paneId)).resolves.toBe(false);
		expect(store.get(editsAtom)[paneId]).toEqual({
			ask: ASK,
			edits: EDITS,
			problem: { error, place: 2 },
		});
		expect(pane()?.isDirty).toBe(true);
	});

	test('a core that does not answer loses nothing', async () => {
		vi.spyOn(ipc().data, 'edit').mockRejectedValue(new Error('gone'));
		await expect(store.set(saveEditsAtom, paneId)).resolves.toBe(false);
		expect(store.get(editsAtom)[paneId]?.edits).toBe(EDITS);
		expect(store.get(editsAtom)[paneId]?.problem).toBeDefined();
	});

	test('their tab does not go to another window', async () => {
		const { id } = store
			.get(workspaceAtom)
			.tabs.find(({ panes }) => panes.some((one) => one.id === paneId))!;

		await store.set(moveTabToWindowAtom, { tabId: id });
		expect(pane()).toBeDefined();
		expect(store.get(editsAtom)[paneId]).toBeDefined();
	});

	test('the ones of an editor that was closed go with it', () => {
		store.set(tidyRunsAtom);
		expect(store.get(editsAtom)[paneId]).toBeDefined();
		store.set(workspaceAtom, { ...store.get(workspaceAtom), tabs: [] });
		store.set(tidyRunsAtom);
		expect(store.get(editsAtom)).toEqual({});
	});
});
