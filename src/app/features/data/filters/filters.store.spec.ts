import { createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
	createBrowserConfig,
	createBrowserIpc,
} from '../../../ipc/ipc.browser.ts';
import { type ObjectFilter } from '../../../ipc/ipc.model.ts';
import { setIpc } from '../../../ipc/ipc.ts';
import { configAtom, updateConfigAtom } from '../../../store/config.store.ts';
import { branchId, groupId, groupOf } from '../branches.model.ts';
import {
	branchesAtom,
	closedCountAtom,
	connectionsAtom,
	loadBranchAtom,
	loadConnectionsAtom,
	openBranchesAtom,
	refreshConnectionAtom,
	removeConnectionAtom,
	saveConnectionAtom,
	searchClosedAtom,
	searchingAtom,
	stopSearchAtom,
} from '../data.store.ts';
import {
	chooseFilterAtom,
	filterOfAtom,
	isSeenAtom,
	removeFilterAtom,
	saveFilterAtom,
} from './filters.store.ts';

const LIVE = 'shop-live';
const root = branchId(LIVE);
const stock = [{ kind: 'schema' as const, name: 'stock' }];
const FILTER: ObjectFilter = {
	id: 'no-tmp',
	name: 'No temporary',
	rules: [
		{
			by: 'starts',
			isIncluded: false,
			isOn: true,
			of: 'name',
			text: 'tmp_',
		},
	],
};

describe('the filters of the databases', () => {
	let bridge = createBrowserIpc();
	const opened = async () => {
		const store = createStore();

		store.set(configAtom, createBrowserConfig());
		await store.set(loadConnectionsAtom);
		// as the tree has it, once a connection was pressed
		store.set(openBranchesAtom, [root]);

		return store;
	};

	beforeEach(() => {
		bridge = createBrowserIpc();
		setIpc(bridge);
	});
	afterEach(() => setIpc());

	test('the one of a schema is over the one of its connection', async () => {
		const store = await opened();
		const nameAt = (path = stock) =>
			store.get(filterOfAtom)(LIVE, path)?.filter?.name;

		await store.set(saveFilterAtom, { branch: root, filter: FILTER });
		expect(nameAt()).toBe('No temporary');

		// none, said of the schema, is none
		await store.set(chooseFilterAtom, {
			branch: branchId(LIVE, stock),
			filterId: '',
		});
		expect(nameAt()).toBeUndefined();
		expect(nameAt([])).toBe('No temporary');

		await store.set(chooseFilterAtom, { branch: branchId(LIVE, stock) });
		expect(nameAt()).toBe('No temporary');

		await store.set(removeFilterAtom, FILTER.id);
		expect(nameAt()).toBeUndefined();
		expect(store.get(configAtom)!.data).toMatchObject({
			filterOf: {},
			filters: [],
		});
	});

	test('a new connection begins with the usual one, and takes it with it', async () => {
		const store = await opened();
		const connection = {
			...store.get(connectionsAtom)![0]!,
			id: 'another',
		};

		await store.set(updateConfigAtom, (config) => ({
			...config,
			data: {
				...config.data,
				defaultFilter: FILTER.id,
				filters: [FILTER],
			},
		}));
		await store.set(saveConnectionAtom, { connection });
		expect(store.get(configAtom)!.data.filterOf).toStrictEqual({
			[branchId('another')]: FILTER.id,
		});

		// one that was there is left as it is
		await store.set(chooseFilterAtom, { branch: branchId('another') });
		await store.set(saveConnectionAtom, { connection });
		expect(store.get(configAtom)!.data.filterOf).toStrictEqual({});

		await store.set(chooseFilterAtom, {
			branch: branchId('another'),
			filterId: FILTER.id,
		});
		await store.set(removeConnectionAtom, 'another');
		expect(store.get(configAtom)!.data.filterOf).toStrictEqual({});
	});

	test('a search reads what is closed, and not what is hidden', async () => {
		const store = await opened();
		const children = vi.spyOn(bridge.data, 'children');

		// what is not connected is not opened for a search
		expect(store.get(closedCountAtom)).toBe(0);
		await store.set(loadBranchAtom, root);
		expect(store.get(closedCountAtom)).toBe(3);

		await store.set(saveFilterAtom, {
			branch: root,
			filter: {
				...FILTER,
				rules: [{ ...FILTER.rules[0]!, of: 'schema', text: 'archive' }],
			},
		});
		expect(store.get(closedCountAtom)).toBe(2);

		children.mockClear();
		await store.set(searchClosedAtom);
		expect(
			children.mock.calls.map(([, path]) => path.at(-1)!.name),
		).toStrictEqual(['public', 'stock']);
		expect(store.get(closedCountAtom)).toBe(0);
		expect(store.get(searchingAtom)).toBeNull();
	});

	test('a search that is stopped reads no more, and one that fails goes on', async () => {
		const store = await opened();

		await store.set(loadBranchAtom, root);

		const children = vi.spyOn(bridge.data, 'children');

		children.mockRejectedValueOnce(new Error('permission denied'));
		await store.set(searchClosedAtom);
		expect(children).toHaveBeenCalledTimes(3);

		await store.set(refreshConnectionAtom, LIVE);
		children.mockClear();

		const going = store.set(searchClosedAtom);

		store.set(stopSearchAtom);
		await going;
		expect(children).toHaveBeenCalledTimes(1);
	});

	test('a folder of kinds is never asked of the server', async () => {
		const store = await opened();
		const path = [{ kind: 'schema' as const, name: 'public' }];
		const folder = groupId(LIVE, path, 'view');

		expect(groupOf(folder)).toBe('view');
		expect(groupOf(branchId(LIVE, path))).toBeUndefined();

		await store.set(loadBranchAtom, root);
		await store.set(loadBranchAtom, branchId(LIVE, path));
		expect(store.get(openBranchesAtom)).toContain(folder);

		const children = vi.spyOn(bridge.data, 'children');

		await store.set(refreshConnectionAtom, LIVE);
		for (const [, asked] of children.mock.calls)
			expect(
				asked.every(({ kind }) => (kind as string) !== 'group'),
			).toBe(true);
		expect(store.get(branchesAtom)[root]).toHaveLength(4);
		expect(
			store.get(isSeenAtom)(store.get(connectionsAtom)![1]!, [
				{ kind: 'schema', name: 'information_schema' },
			]),
		).toBe(false);
	});
});
