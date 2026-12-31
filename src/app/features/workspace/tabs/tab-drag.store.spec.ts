import { createStore } from 'jotai';
import { describe, expect, test } from 'vitest';
import { type Tab, type Workspace } from '../tabs.model.ts';
import { workspaceAtom } from '../workspace.store.ts';
import {
	dropDraggedAtom,
	INCOMING,
	incomingTabAtom,
	shownWorkspaceAtom,
	tabDragAtom,
} from './tab-drag.store.ts';

const tab = (id: string, groupId?: string): Tab => ({
	id,
	activePaneId: id,
	groupId,
	panes: [
		{
			id,
			kind: 'terminal',
			launch: { args: [], command: 'sh' },
			title: id,
		},
	],
});

const withTabs = (workspace: Partial<Workspace> = {}) => {
	const store = createStore();

	store.set(workspaceAtom, {
		activeTabId: 'a',
		groups: [{ id: 'g', collapsed: true, color: 'blue', name: 'g' }],
		tabs: [tab('a'), tab('b', 'g'), tab('c')],
		...workspace,
	});

	return store;
};
const idsOf = ({ tabs }: Workspace) => tabs.map(({ id }) => id);

describe('a tab held on a folded group', () => {
	// tests
	test('it opens for it, and folds again when it is let go elsewhere', () => {
		const store = withTabs();

		store.set(tabDragAtom, { id: 'a', kind: 'tab', opened: 'g' });
		expect(store.get(shownWorkspaceAtom).groups[0]!.collapsed).toBe(false);

		store.set(tabDragAtom, {
			id: 'a',
			kind: 'tab',
			opened: 'g',
			place: { index: 2 },
		});
		store.set(dropDraggedAtom);
		expect(store.get(workspaceAtom).groups[0]!.collapsed).toBe(true);
		expect(idsOf(store.get(workspaceAtom))).toStrictEqual(['b', 'c', 'a']);
	});

	test('let go before it opens, it goes in it, last', () => {
		const store = withTabs();

		store.set(tabDragAtom, { id: 'a', into: 'g', kind: 'tab' });
		// the bar does not move under the pointer
		expect(idsOf(store.get(shownWorkspaceAtom))).toStrictEqual([
			'a',
			'b',
			'c',
		]);
		store.set(dropDraggedAtom);

		const { groups, tabs } = store.get(workspaceAtom);

		expect(tabs.map(({ groupId, id }) => [id, groupId])).toStrictEqual([
			['b', 'g'],
			['a', 'g'],
			['c', undefined],
		]);
		expect(groups[0]!.collapsed).toBe(true);
	});

	test('let go in it, it stays open', () => {
		const store = withTabs();

		store.set(tabDragAtom, {
			id: 'a',
			kind: 'tab',
			opened: 'g',
			place: { groupId: 'g', index: 1 },
		});
		store.set(dropDraggedAtom);

		const { groups, tabs } = store.get(workspaceAtom);

		expect(groups[0]!.collapsed).toBe(false);
		expect(tabs.find(({ id }) => id === 'a')!.groupId).toBe('g');
	});
});

describe('a tab let go on another', () => {
	// tests
	test('the two are shown as a group, which is made once it is let go', () => {
		const store = withTabs({
			groups: [],
			tabs: [tab('a'), tab('b'), tab('c')],
		});
		const before = store.get(workspaceAtom);
		const group = { id: 'new', color: 'blue', name: 'New' } as const;
		const joined = [
			['b', undefined],
			['c', 'new'],
			['a', 'new'],
		];
		const inGroups = ({ tabs }: Workspace) =>
			tabs.map(({ groupId, id }) => [id, groupId]);

		store.set(tabDragAtom, {
			id: 'a',
			joins: { group, onto: 'c' },
			kind: 'tab',
		});
		expect(inGroups(store.get(shownWorkspaceAtom))).toStrictEqual(joined);
		expect(store.get(workspaceAtom)).toBe(before);

		// taken away from it, all is as it was
		store.set(tabDragAtom, { id: 'a', kind: 'tab' });
		expect(store.get(shownWorkspaceAtom)).toBe(before);

		store.set(tabDragAtom, {
			id: 'a',
			joins: { group, onto: 'c' },
			kind: 'tab',
		});
		store.set(dropDraggedAtom);
		expect(inGroups(store.get(workspaceAtom))).toStrictEqual(joined);
	});
});

describe('a tab of another window over this one', () => {
	// tests
	test('it is shown where it would go, and nothing changes until it arrives', () => {
		const store = withTabs();
		const before = store.get(workspaceAtom);

		store.set(incomingTabAtom, {
			color: 'green',
			label: 'api',
			place: { index: 0 },
		});

		const shown = store.get(shownWorkspaceAtom);

		expect(idsOf(shown)).toStrictEqual([INCOMING, 'a', 'b', 'c']);
		expect(shown.activeTabId).toBe('a');
		expect(shown.tabs[0]).toMatchObject({ color: 'green' });
		expect(store.get(workspaceAtom)).toBe(before);

		store.set(incomingTabAtom, { label: 'api' });
		expect(idsOf(store.get(shownWorkspaceAtom)).at(-1)).toBe(INCOMING);
	});
});
