import { describe, expect, test } from 'vitest';
import {
	closePane,
	EMPTY_WORKSPACE,
	focusPane,
	type NewPane,
	openTab,
} from '../tabs.model.ts';
import { closedTo, heldOf, recentAfter, tabAt } from './recent.model.ts';

const pane = (id: string): NewPane => ({
	id,
	kind: 'terminal',
	launch: { args: [], command: 'sh' },
	title: id,
});

const three = ['a', 'b', 'c'].reduce(
	(workspace, id) => openTab(workspace, pane(id)),
	EMPTY_WORKSPACE,
);

describe('recentAfter', () => {
	test('the tab on show goes first, the rest keep their order', () => {
		// opened one after another: the last one is on show
		expect(recentAfter([], three)).toEqual(['c', 'a', 'b']);
		expect(recentAfter(['c', 'b', 'a'], focusPane(three, 'a'))).toEqual([
			'a',
			'c',
			'b',
		]);
	});

	test('a tab that is gone is forgotten, and nothing changes for nothing', () => {
		const recent = ['c', 'b', 'a'];

		expect(recentAfter(recent, three)).toBe(recent);
		expect(recentAfter(recent, closePane(three, 'b'))).toEqual(['c', 'a']);
	});
});

describe('closedTo', () => {
	test('closing the tab on show goes to the one used before it', () => {
		// on c, having been on a before: its neighbour is b
		const after = closePane(three, 'c');

		expect(after.activeTabId).toBe('b');
		expect(closedTo(three, after, ['c', 'a', 'b']).activeTabId).toBe('a');
	});

	test('closing another tab moves nothing', () => {
		const after = closePane(three, 'a');

		expect(closedTo(three, after, ['c', 'a', 'b'])).toBe(after);
	});
});

describe('tabAt', () => {
	test('a number names a tab, and nine the last one', () => {
		expect(tabAt(three, 1)).toBe('a');
		expect(tabAt(three, 3)).toBe('c');
		expect(tabAt(three, 4)).toBeUndefined();
		expect(tabAt(three, 9)).toBe('c');
	});
});

describe('heldOf', () => {
	test('what is held while the tabs are gone through', () => {
		expect(heldOf('ctrl+tab', false)).toEqual(['ctrl']);
		expect(heldOf('mod+shift+e', true)).toEqual(['meta']);
		// shift alone is what is held; with another, what goes backwards
		expect(heldOf('shift+tab', false)).toEqual(['shift']);
		expect(heldOf('f6', false)).toEqual([]);
	});
});
