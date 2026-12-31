import { createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createBrowserIpc } from '../../ipc/ipc.browser.ts';
import { setIpc } from '../../ipc/ipc.ts';
import { workspaceAtom } from '../workspace/workspace.store.ts';
import {
	branchId,
	disconnectAtom,
	loadBranchAtom,
	loadConnectionsAtom,
	loadNamesAtom,
	namesAtom,
	namesKey,
	nodeIn,
	openQueryAtom,
	queryPanesAtom,
	readBranch,
	runsAtom,
	runScriptAtom,
	serversAtom,
	tidyRunsAtom,
} from './data.store.ts';

describe('an editor of a database', () => {
	const bridge = createBrowserIpc();
	const run = vi.spyOn(bridge.data, 'run');
	const columns = vi.spyOn(bridge.data, 'columns');

	beforeEach(() => {
		setIpc(bridge);
		run.mockResolvedValue(undefined);
		columns.mockResolvedValue([]);
	});
	afterEach(() => {
		setIpc();
		vi.clearAllMocks();
	});

	const opened = async (path: { kind: 'database'; name: string }[] = []) => {
		const store = createStore();

		await store.set(loadConnectionsAtom);

		const connection = (await bridge.data.list())[0]!;
		const paneId = store.set(openQueryAtom, { connection, path });

		return { connection, paneId, store };
	};

	test('runs in the database it was opened for', async () => {
		const { connection, paneId, store } = await opened([
			{ kind: 'database', name: 'APP' },
		]);
		const pane = store
			.get(workspaceAtom)
			.tabs.flatMap(({ panes }) => panes)
			.find(({ id }) => id === paneId)!;

		await store.set(runScriptAtom, {
			allowed: 'read',
			at: { column: 1, line: 1 },
			database: pane.query!.database,
			id: connection.id,
			paneId,
			script: 'SELECT 1',
		});

		expect(run).toHaveBeenCalledWith(
			expect.objectContaining({ database: 'APP', editor: paneId }),
			expect.any(Function),
		);
	});

	test('has the names of its database, and not of another', async () => {
		const { connection, store } = await opened();
		const { id } = connection;
		const of = (name: string) => ({
			id,
			path: [{ kind: 'database' as const, name }],
		});

		await store.set(loadNamesAtom, of('one'));
		await store.set(loadNamesAtom, of('other'));
		await store.set(loadNamesAtom, of('one'));
		await store.set(loadNamesAtom, { id });

		expect(columns).toHaveBeenCalledTimes(3);
		expect(Object.keys(store.get(namesAtom)).toSorted()).toStrictEqual(
			[
				namesKey(id),
				namesKey(id, 'one'),
				namesKey(id, 'other'),
			].toSorted(),
		);

		// a connection that is closed takes all of them
		await store.set(disconnectAtom, id);

		expect(store.get(namesAtom)).toStrictEqual({});
	});

	test('a branch that cannot be read leaves its connection as it was', async () => {
		const { connection, store } = await opened();
		const { id } = connection;
		const children = vi.spyOn(bridge.data, 'children');
		const refused = { kind: 'server', message: 'no privilege' };

		await store.set(loadBranchAtom, branchId(id));
		children.mockRejectedValueOnce(refused);

		await expect(
			store.set(
				loadBranchAtom,
				branchId(id, [{ kind: 'schema', name: 'secret' }]),
			),
		).rejects.toBe(refused);
		expect(store.get(serversAtom)[id]).not.toHaveProperty('kind');

		// what the connection itself says is told of it
		children.mockRejectedValueOnce(refused);
		await expect(store.set(loadBranchAtom, branchId(id))).rejects.toBe(
			refused,
		);
		expect(store.get(serversAtom)[id]).toStrictEqual(refused);
	});

	test('finds the node of a row with no walk, the first of a name', () => {
		const nodes = [
			{ hasChildren: true, kind: 'table', name: 'a' },
			{ detail: 'first', hasChildren: false, kind: 'view', name: 'b' },
			{ detail: 'second', hasChildren: false, kind: 'view', name: 'b' },
		] as const;

		expect(nodeIn(nodes, { kind: 'view', name: 'b' })).toBe(nodes[1]);
		expect(nodeIn(nodes, { kind: 'table', name: 'b' })).toBeUndefined();
		expect(nodeIn(undefined, { kind: 'table', name: 'a' })).toBeUndefined();
		expect(nodeIn(nodes, undefined)).toBeUndefined();

		const branch = branchId('one', [{ kind: 'schema', name: 'x' }]);

		// read once, and given again
		expect(readBranch(branch)).toBe(readBranch(branch));
		expect(readBranch(branch)).toStrictEqual({
			id: 'one',
			path: [{ kind: 'schema', name: 'x' }],
		});
	});

	test('lets go of what it gave when it is closed', async () => {
		const { connection, paneId, store } = await opened();
		const other = store.set(openQueryAtom, { connection });

		for (const pane of [paneId, other])
			await store.set(runScriptAtom, {
				allowed: 'read',
				at: { column: 1, line: 1 },
				id: connection.id,
				paneId: pane,
				script: 'SELECT 1',
			});

		expect(Object.keys(store.get(runsAtom))).toHaveLength(2);

		const before = store.get(runsAtom);

		// nothing closed: nothing is written
		store.set(tidyRunsAtom);
		expect(store.get(runsAtom)).toBe(before);

		const workspace = store.get(workspaceAtom);

		store.set(workspaceAtom, {
			...workspace,
			tabs: workspace.tabs.filter(({ panes }) =>
				panes.every(({ id }) => id !== other),
			),
		});
		expect(store.get(queryPanesAtom)).toBe(paneId);

		store.set(tidyRunsAtom);
		expect(Object.keys(store.get(runsAtom))).toStrictEqual([paneId]);
	});
});
