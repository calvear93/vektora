import { createStore } from 'jotai';
import { describe, expect, test } from 'vitest';
import {
	closeTab,
	cycleTab,
	dockTab,
	EMPTY_WORKSPACE,
	focusPane,
	mainTab,
	type NewPane,
	nestTabs,
	openDocument,
	openTab,
	readSession,
	saveSession,
	settleDocks,
	stripTabs,
	tabSections,
	undockTab,
	type Workspace,
} from './tabs.model.ts';
import { openFirstTerminalAtom, workspaceAtom } from './workspace.store.ts';

const terminal = (id: string): NewPane => ({
	id,
	kind: 'terminal',
	launch: { args: [], command: 'sh' },
	title: id,
});
const file = (id: string): NewPane => ({
	id,
	document: { isPreview: true, path: `/work/${id}.md` },
	kind: 'document',
	launch: { args: [], command: '' },
	title: id,
});
const open = (...ids: string[]) =>
	ids.reduce(
		(workspace, id) => openTab(workspace, terminal(id)),
		EMPTY_WORKSPACE,
	);
/** Changes the tabs as the store does. */
const turn = (
	workspace: Workspace,
	change: (workspace: Workspace) => Workspace,
) => nestTabs(settleDocks(workspace, change(workspace)));
const names = (workspace: Workspace) =>
	tabSections(workspace).flatMap(({ tabs }) => tabs.map(({ id }) => id));

describe('a tab taken to a bar', () => {
	const docked = turn(open('a', 'b', 'c'), (now) =>
		dockTab(focusPane(now, 'b'), 'b', 'bottom'),
	);

	test('is not among the tabs, and has the keyboard', () => {
		expect(names(docked)).toStrictEqual(['a', 'c']);
		expect(docked.activeTabId).toBe('b');
	});

	test('leaves on show the one that took its place', () => {
		expect(mainTab(docked)?.id).toBe('c');
		expect(mainTab(turn(docked, (now) => focusPane(now, 'a')))?.id).toBe(
			'a',
		);
	});

	test('what is on show stays while the keyboard is in the bar', () => {
		const there = turn(docked, (now) => focusPane(now, 'a'));
		const back = turn(there, (now) => focusPane(now, 'b'));

		expect(back.activeTabId).toBe('b');
		expect(mainTab(back)?.id).toBe('a');
	});

	test('is not gone through with the other tabs', () => {
		const next = turn(docked, (now) => cycleTab(now, 1));

		expect(next.activeTabId).toBe('a');
		expect(turn(next, (now) => cycleTab(now, 1)).activeTabId).toBe('c');
	});

	test('closed, gives the keyboard to the one on show', () => {
		const left = turn(docked, (now) => closeTab(now, 'b'));

		expect(left.activeTabId).toBe('c');
		expect(left).not.toHaveProperty('mainTabId');
	});

	test('stays when the last of the tabs is closed', () => {
		const alone = ['a', 'c'].reduce(
			(now, id) => turn(now, (before) => closeTab(before, id)),
			turn(docked, (now) => focusPane(now, 'a')),
		);

		expect(alone.tabs.map(({ id }) => id)).toStrictEqual(['b']);
		expect(alone.activeTabId).toBeNull();
		expect(mainTab(alone)).toBeUndefined();
	});

	test('goes back among them, and is on show', () => {
		const back = turn(docked, (now) => undockTab(now, 'b'));

		expect(names(back)).toStrictEqual(['a', 'c', 'b']);
		expect(mainTab(back)?.id).toBe('b');
	});

	test('leaves the files under it as tabs of their own', () => {
		const nested = openDocument(open('a'), file('notes'));
		const parted = turn(nested, (now) => dockTab(now, 'a', 'right'));

		expect(nested.tabs[1].parentId).toBe('a');
		expect(stripTabs(parted).map(({ parentId }) => parentId)).toStrictEqual(
			[undefined],
		);
	});

	test('nothing goes under it, and a look at a file is kept', () => {
		const taken = turn(openDocument(open('a'), file('one')), (now) =>
			dockTab(now, 'one', 'right'),
		);
		const opened = turn(taken, (now) => openDocument(now, file('two')));

		expect(opened.tabs.map(({ id }) => id)).toStrictEqual([
			'a',
			'two',
			'one',
		]);
		expect(opened.tabs[1].parentId).toBeUndefined();
	});

	test('is there in the next run, in its bar', async () => {
		const store = createStore();
		const pane = { file: 'C:/work/a.md', title: 'a' };

		await store.set(openFirstTerminalAtom, {
			session: {
				groups: [],
				version: 1,
				tabs: [
					{ id: 'a', panes: [pane] },
					{ dock: 'bottom', id: 'b', panes: [pane] },
					{ dock: 'nowhere', id: 'c', panes: [pane] },
				],
			},
		});

		expect(
			store.get(workspaceAtom).tabs.map(({ dock }) => dock),
		).toStrictEqual([undefined, undefined, 'bottom']);
		expect(
			readSession(saveSession(docked))?.tabs.map(({ dock }) => dock),
		).toStrictEqual([undefined, undefined, 'bottom']);
		// the one among the tabs is where it goes on
		expect(saveSession(docked).active).toBe(1);
	});
});

describe('tabs in a bar that are already settled', () => {
	const docked = turn(open('a', 'b', 'c'), (now) =>
		dockTab(focusPane(now, 'b'), 'b', 'bottom'),
	);

	test('are given back as they are: who reads them is not woken', () => {
		expect(settleDocks(docked, docked)).toBe(docked);
		// a change that moves no tab keeps the same list of them
		expect(settleDocks(docked, { ...docked }).tabs).toBe(docked.tabs);
	});

	test('told to the store again, change nothing', () => {
		const store = createStore();
		let told = 0;

		store.set(workspaceAtom, docked);

		const kept = store.get(workspaceAtom);

		store.sub(workspaceAtom, () => {
			told += 1;
		});
		store.set(workspaceAtom, kept);

		expect(told).toBe(0);
		expect(store.get(workspaceAtom)).toBe(kept);
	});
});
