import { expect, test } from 'vitest';
import { type Tab, type TabSection, type Workspace } from '../tabs.model.ts';
import { shownTabs } from './TabStrip.tsx';

const tab = (id: string, more: Partial<Tab> = {}) =>
	({ id, panes: [], ...more }) as unknown as Tab;

const shownOf = (tabs: Tab[], collapsed: boolean, dragged?: string) => {
	const section: TabSection = {
		group: { collapsed, color: 'blue', id: 'g', name: 'g' },
		tabs,
	};

	return shownTabs(
		section,
		{ activeId: 'other', groups: [], tabs } as unknown as Workspace,
		dragged,
	).map(({ id }) => id);
};

test('a folded group keeps its favourites on show, in their order', () => {
	const tabs = [tab('a'), tab('b', { isStarred: true }), tab('c')];

	expect(shownOf(tabs, true)).toStrictEqual(['b']);
	expect(shownOf(tabs, true, 'c')).toStrictEqual(['b', 'c']);
	expect(shownOf(tabs, false)).toStrictEqual(['a', 'b', 'c']);
});

test('a favourite file is on show when the ones of its tab are folded', () => {
	const tabs = [
		tab('a', { isFolded: true }),
		tab('f', { parentId: 'a' }),
		tab('s', { isStarred: true, parentId: 'a' }),
	];

	expect(shownOf(tabs, false)).toStrictEqual(['a', 's']);
});
