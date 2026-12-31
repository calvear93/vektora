import { describe, expect, test } from 'vitest';
import {
	activePane,
	canSplit,
	closePane,
	closeTab,
	cycleTab,
	dockPane,
	draftPath,
	EMPTY_WORKSPACE,
	exportTab,
	focusPane,
	folderName,
	groupTab,
	importTab,
	isDraft,
	layoutFrom,
	layoutOf,
	MAX_PANES,
	placeGroup,
	placeTab,
	type NewPane,
	openDocument,
	openTab,
	popPane,
	readSession,
	readTransfer,
	restartPane,
	shellInPlace,
	saveSession,
	shiftTab,
	splitTab,
	styleTab,
	tabIcon,
	tabSections,
	tabTitle,
	ungroup,
	updateGroup,
	tabFacts,
	updatePane,
	type Workspace,
	zoomPane,
} from './tabs.model.ts';

const pane = (id: string): NewPane => ({
	id,
	kind: 'terminal',
	launch: { args: [], command: 'sh' },
	title: id,
});

const ids = (workspace: typeof EMPTY_WORKSPACE) =>
	workspace.tabs.map((tab) => tab.panes.map(({ id }) => id).join('+'));

describe('tabs', () => {
	test('a new tab becomes the current one', () => {
		const workspace = openTab(
			openTab(EMPTY_WORKSPACE, pane('a')),
			pane('b'),
		);

		expect(ids(workspace)).toStrictEqual(['a', 'b']);
		expect(workspace.activeTabId).toBe('b');
		expect(activePane(workspace)?.id).toBe('b');
	});

	test('a split adds a pane to the current tab, up to four', () => {
		const one = openTab(EMPTY_WORKSPACE, pane('a'));

		expect(canSplit(one)).toBe(true);

		const two = splitTab(one, pane('b'));

		expect(ids(two)).toStrictEqual(['a+b']);
		expect(activePane(two)?.id).toBe('b');
		expect(canSplit(two)).toBe(true);

		const four = splitTab(splitTab(two, pane('c')), pane('d'));

		expect(ids(four)).toStrictEqual(['a+b+c+d']);
		expect(canSplit(four)).toBe(false);
		// a full tab sends the next pane to a tab of its own
		expect(ids(splitTab(four, pane('e')))).toStrictEqual(['a+b+c+d', 'e']);
	});

	test('a split takes half of the current pane, at the edge it is told', () => {
		const two = splitTab(openTab(EMPTY_WORKSPACE, pane('a')), pane('b'));
		const three = splitTab(two, pane('c'), 'bottom');

		// `b` was the current pane: it is the one that shares its space
		expect(layoutOf(three.tabs[0])).toStrictEqual({
			direction: 'row',
			first: 'a',
			second: { direction: 'column', first: 'b', second: 'c' },
		});
	});

	test('a tab that was never arranged has its panes side by side', () => {
		const workspace = splitTab(
			openTab(EMPTY_WORKSPACE, pane('a')),
			pane('b'),
		);
		const [tab] = workspace.tabs;

		expect(layoutOf({ ...tab, layout: undefined })).toStrictEqual({
			direction: 'row',
			first: 'a',
			second: 'b',
		});
		// and so has one whose layout is about other panes
		expect(layoutOf({ ...tab, layout: 'gone' })).toStrictEqual({
			direction: 'row',
			first: 'a',
			second: 'b',
		});
	});

	test('a pane dropped on another of its tab moves there, or swaps with it', () => {
		const workspace = splitTab(
			openTab(EMPTY_WORKSPACE, pane('a')),
			pane('b'),
		);

		expect(
			layoutOf(dockPane(workspace, 'a', 'b', 'bottom').tabs[0]),
		).toStrictEqual({ direction: 'column', first: 'b', second: 'a' });
		expect(
			layoutOf(dockPane(workspace, 'a', 'b', 'center').tabs[0]),
		).toStrictEqual({ direction: 'row', first: 'b', second: 'a' });
		expect(activePane(dockPane(workspace, 'a', 'b', 'top'))?.id).toBe('a');
	});

	test('a pane dropped on a pane of another tab joins that tab', () => {
		const workspace = openTab(
			openTab(EMPTY_WORKSPACE, pane('a')),
			pane('b'),
		);
		const docked = dockPane(workspace, 'b', 'a', 'left');

		expect(ids(docked)).toStrictEqual(['a+b']);
		expect(layoutOf(docked.tabs[0])).toStrictEqual({
			direction: 'row',
			first: 'b',
			second: 'a',
		});
		expect(docked.activeTabId).toBe('a');
		expect(activePane(docked)?.id).toBe('b');
	});

	test('a tab that is full takes no pane of another', () => {
		const full = ['b', 'c', 'd'].reduce(
			(workspace, id) => splitTab(workspace, pane(id)),
			openTab(EMPTY_WORKSPACE, pane('a')),
		);
		const workspace = openTab(full, pane('e'));

		expect(dockPane(workspace, 'e', 'a', 'left')).toBe(workspace);
	});

	test('a pane is given a tab of its own, after the one it was in', () => {
		const workspace = openTab(
			splitTab(openTab(EMPTY_WORKSPACE, pane('a')), pane('b')),
			pane('c'),
		);
		const popped = popPane(workspace, 'b');

		expect(ids(popped)).toStrictEqual(['a', 'b', 'c']);
		expect(popped.activeTabId).toBe('b');
		// alone in its tab, a pane stays where it is
		expect(popPane(popped, 'c')).toBe(popped);
	});

	test('a split with no tab open opens one', () => {
		expect(ids(splitTab(EMPTY_WORKSPACE, pane('a')))).toStrictEqual(['a']);
	});

	test('closing one of two panes keeps the tab on the other', () => {
		const workspace = splitTab(
			openTab(EMPTY_WORKSPACE, pane('a')),
			pane('b'),
		);
		const closed = closePane(workspace, 'b');

		expect(ids(closed)).toStrictEqual(['a']);
		expect(activePane(closed)?.id).toBe('a');
	});

	test('closing the last pane closes its tab and goes to the next one', () => {
		const workspace = ['a', 'b', 'c'].reduce(
			(next, id) => openTab(next, pane(id)),
			EMPTY_WORKSPACE,
		);
		const middle = closePane(focusPane(workspace, 'b'), 'b');

		expect(ids(middle)).toStrictEqual(['a', 'c']);
		expect(middle.activeTabId).toBe('c');

		const last = closePane(middle, 'c');

		expect(last.activeTabId).toBe('a');
		expect(closePane(last, 'a')).toStrictEqual(EMPTY_WORKSPACE);
	});

	test('closing a tab that is not the current one keeps the current one', () => {
		const workspace = openTab(
			openTab(EMPTY_WORKSPACE, pane('a')),
			pane('b'),
		);

		expect(closeTab(workspace, 'a').activeTabId).toBe('b');
	});

	test('closing a tab closes both of its panes', () => {
		const workspace = splitTab(
			openTab(EMPTY_WORKSPACE, pane('a')),
			pane('b'),
		);

		expect(closeTab(workspace, 'a')).toStrictEqual(EMPTY_WORKSPACE);
	});

	test('cycling goes around the ends', () => {
		const workspace = ['a', 'b', 'c'].reduce(
			(next, id) => openTab(next, pane(id)),
			EMPTY_WORKSPACE,
		);

		expect(cycleTab(workspace, 1).activeTabId).toBe('a');
		expect(cycleTab(workspace, -1).activeTabId).toBe('b');
		expect(cycleTab(EMPTY_WORKSPACE, 1)).toBe(EMPTY_WORKSPACE);
	});

	test('a pane keeps what changes of it', () => {
		const workspace = updatePane(openTab(EMPTY_WORKSPACE, pane('a')), 'a', {
			exitCode: 3,
			title: 'build',
		});

		expect(activePane(workspace)).toMatchObject({
			exitCode: 3,
			title: 'build',
		});
	});

	test('an unknown pane changes nothing', () => {
		const workspace = openTab(EMPTY_WORKSPACE, pane('a'));

		expect(closePane(workspace, 'zz')).toBe(workspace);
		expect(focusPane(workspace, 'zz')).toBe(workspace);
	});
});

/** Tabs a, b, c and d, each with a pane named after it. */
const four = () =>
	['a', 'b', 'c', 'd'].reduce<Workspace>(
		(workspace, id) => openTab(workspace, pane(id)),
		EMPTY_WORKSPACE,
	);

const tabOf = (workspace: Workspace, paneId: string) =>
	workspace.tabs.find((tab) => tab.panes.some(({ id }) => id === paneId))!;

/** The tabs in order, those of a group between brackets. */
const layout = (workspace: Workspace) =>
	tabSections(workspace)
		.map(({ group, tabs }) => {
			const names = tabs.map((tab) => tab.panes[0].id).join(' ');

			return group ? `[${group.name}: ${names}]` : names;
		})
		.join(' ');

const grouped = () => {
	const workspace = four();
	const withGroup = groupTab(workspace, tabOf(workspace, 'b').id, {
		id: 'g',
		color: 'green',
		name: 'api',
	});

	return placeTab(withGroup, tabOf(withGroup, 'c').id, {
		groupId: tabOf(withGroup, 'b').groupId,
		index: 1,
	});
};

describe('how a tab looks', () => {
	test('its card tells what each pane runs, where, and whether it still does', () => {
		const workspace = updatePane(splitTab(four(), pane('e')), 'e', {
			cwd: '/work/api',
			exitCode: 2,
		});
		const facts = tabFacts(tabOf(workspace, 'd'));

		expect(facts.map(({ paneId }) => paneId)).toStrictEqual(['d', 'e']);
		expect(facts[0]).toMatchObject({
			command: 'sh',
			exitCode: null,
			folder: undefined,
			isEnded: false,
			kind: 'terminal',
		});
		expect(facts[1]).toMatchObject({
			exitCode: 2,
			folder: '/work/api',
			isEnded: true,
		});
	});

	test('it is named after its pane until the person names it', () => {
		const workspace = four();
		const tab = tabOf(workspace, 'a');
		const named = styleTab(workspace, tab.id, { name: '  build  ' });

		expect(tabTitle(tab)).toBe('a');
		expect(tabTitle(tabOf(named, 'a'))).toBe('build');
		// a name of nothing gives the name of the pane back
		expect(
			tabTitle(tabOf(styleTab(named, tab.id, { name: ' ' }), 'a')),
		).toBe('a');
	});

	test('its icon is the one chosen, or what it holds', () => {
		const workspace = splitTab(four(), pane('e'));
		const tab = tabOf(workspace, 'd');

		expect(tabIcon(tabOf(workspace, 'a'))).toBe('terminal');
		expect(tabIcon(tab)).toBe('columns');
		expect(
			tabIcon(tabOf(styleTab(workspace, tab.id, { icon: 'star' }), 'd')),
		).toBe('star');
	});

	test('a folder is told by its last part', () => {
		expect(folderName('C:\\work\\vektora')).toBe('vektora');
		expect(folderName('/home/me/api/')).toBe('api');
		expect(folderName('C:\\')).toBe('C:\\');
		expect(folderName(undefined)).toBe('');
	});
});

describe('a pane that fills its tab', () => {
	test('takes the keyboard, and gives the tab back when asked again', () => {
		const split = splitTab(openTab(EMPTY_WORKSPACE, pane('a')), pane('b'));
		const zoomed = zoomPane(split, 'a');

		expect(zoomed.tabs[0]).toMatchObject({
			activePaneId: 'a',
			zoomedPaneId: 'a',
		});
		expect(zoomPane(zoomed, 'b').tabs[0].zoomedPaneId).toBeUndefined();
	});

	test('is nothing for a tab of one pane', () => {
		const workspace = openTab(EMPTY_WORKSPACE, pane('a'));

		expect(zoomPane(workspace, 'a').tabs[0].zoomedPaneId).toBeUndefined();
	});

	test('the tab is whole again when the pane closes', () => {
		const split = splitTab(openTab(EMPTY_WORKSPACE, pane('a')), pane('b'));

		expect(
			closePane(zoomPane(split, 'a'), 'a').tabs[0].zoomedPaneId,
		).toBeUndefined();
	});
});

describe('the order of the tabs and their groups', () => {
	test('a tab goes to the place it is dropped at', () => {
		const workspace = four();
		const { id } = tabOf(workspace, 'd');

		expect(layout(placeTab(workspace, id, { index: 1 }))).toBe('a d b c');
		expect(layout(placeTab(workspace, id, { index: 0 }))).toBe('d a b c');
		expect(placeTab(workspace, id, { index: 3 })).toBe(workspace);
		expect(placeTab(workspace, id, { index: 99 })).toBe(workspace);
		expect(placeTab(workspace, 'none', { index: 0 })).toBe(workspace);
	});

	test('a loose tab never lands in the middle of a group', () => {
		const workspace = grouped();
		const { groupId } = tabOf(workspace, 'b');
		const put = (name: string, index: number, group?: string) =>
			layout(
				placeTab(workspace, tabOf(workspace, name).id, {
					groupId: group,
					index,
				}),
			);

		expect(put('d', 2)).toBe('a [api: c b] d');
		expect(put('d', 1)).toBe('a d [api: c b]');
		expect(put('d', 2, groupId)).toBe('a [api: c d b]');
		// a place outside of the group it goes in is the nearest one inside
		expect(put('a', 9, groupId)).toBe('[api: c b a] d');
		expect(put('d', 0, groupId)).toBe('a [api: d c b]');
	});

	test('a tab leaves its group at the very place it was, on either side', () => {
		const workspace = grouped();

		expect(
			layout(placeTab(workspace, tabOf(workspace, 'c').id, { index: 1 })),
		).toBe('a c [api: b] d');
		expect(
			layout(placeTab(workspace, tabOf(workspace, 'b').id, { index: 2 })),
		).toBe('a [api: c] b d');
	});

	test('a group moves whole, between the others', () => {
		const workspace = grouped();
		const groupId = tabOf(workspace, 'b').groupId!;

		expect(layout(placeGroup(workspace, groupId, 0))).toBe(
			'[api: c b] a d',
		);
		expect(layout(placeGroup(workspace, groupId, 2))).toBe(
			'a d [api: c b]',
		);
		expect(placeGroup(workspace, groupId, 1)).toBe(workspace);
		expect(placeGroup(workspace, 'none', 0)).toBe(workspace);
	});

	test('a tab dropped on one of a group joins the group', () => {
		expect(layout(grouped())).toBe('a [api: c b] d');
	});

	test('a tab steps out of its group at its edge, and around another group', () => {
		const workspace = grouped();
		const out = shiftTab(workspace, tabOf(workspace, 'b').id, 1);
		const around = shiftTab(workspace, tabOf(workspace, 'a').id, 1);

		expect(layout(out)).toBe('a [api: c] b d');
		expect(layout(around)).toBe('[api: c b] a d');
	});

	test('a group with no tab left is gone', () => {
		const workspace = grouped();
		const closed = closeTab(
			closeTab(workspace, tabOf(workspace, 'b').id),
			tabOf(workspace, 'c').id,
		);

		expect(closed.groups).toHaveLength(0);
		expect(layout(closed)).toBe('a d');
	});

	test('a group keeps its name when it is given none, and lets its tabs go', () => {
		const workspace = updateGroup(grouped(), 'g', {
			collapsed: true,
			name: ' ',
		});

		expect(workspace.groups[0]).toMatchObject({
			collapsed: true,
			name: 'api',
		});
		expect(layout(ungroup(workspace, 'g'))).toBe('a c b d');
		expect(ungroup(workspace, 'g').groups).toHaveLength(0);
	});
});

describe('the session kept for the next run', () => {
	test('keeps the terminals with their folder, look and group, not the agents', () => {
		let workspace = grouped();

		workspace = styleTab(workspace, tabOf(workspace, 'c').id, {
			color: 'pink',
			name: 'server',
		});
		workspace = updatePane(workspace, 'c', { cwd: '/srv/api' });
		workspace = openTab(workspace, { ...pane('bot'), kind: 'agent' });
		// a terminal whose process ended is not one to open again
		workspace = updatePane(workspace, 'd', { exitCode: 0 });

		const saved = saveSession(workspace);

		expect(saved.tabs.map(({ panes }) => panes[0].title)).toStrictEqual([
			'a',
			'c',
			'b',
		]);
		expect(saved.tabs[1]).toMatchObject({
			groupId: 'g',
			color: 'pink',
			name: 'server',
			panes: [{ cwd: '/srv/api', title: 'c' }],
		});
		expect(saved.groups.map(({ name }) => name)).toStrictEqual(['api']);
		// the agent was the current tab: no kept tab is
		expect(saved.active).toBeUndefined();
	});

	test('what was written is read back the same', () => {
		const saved = saveSession(grouped());

		// keys with nothing in them are not written: the same but for those
		expect(readSession(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
	});

	test('a file that is not a session is no session', () => {
		expect(readSession(null)).toBeNull();
		expect(readSession({ tabs: [], version: 2 })).toBeNull();
		expect(readSession({ version: 1 })).toBeNull();
	});

	test('what does not belong in a session is left out of it', () => {
		const session = readSession({
			active: 9,
			groups: [{ id: 'g', color: 'plaid', name: 'api' }, { id: 'x' }],
			version: 1,
			tabs: [
				{ groupId: 'gone', color: 'plaid', panes: [{ title: 'a' }] },
				{ panes: [] },
				{ panes: [{}, {}, {}, {}, {}, {}] },
			],
		});

		expect(session?.groups).toStrictEqual([
			{ id: 'g', collapsed: false, color: 'blue', name: 'api' },
		]);
		expect(session?.tabs).toHaveLength(2);
		expect(session?.tabs[0].color).toBeUndefined();
		expect(session?.tabs[0].groupId).toBeUndefined();
		expect(session?.tabs[1].panes).toHaveLength(MAX_PANES);
		expect(session?.active).toBeUndefined();
	});
});

describe('the layout kept for the next run', () => {
	test('is kept by the places of the panes, and read back by their ids', () => {
		const workspace = splitTab(
			splitTab(openTab(EMPTY_WORKSPACE, pane('a')), pane('b')),
			pane('c'),
			'bottom',
		);
		const [saved] = saveSession(workspace).tabs;

		expect(saved.layout).toStrictEqual({
			direction: 'row',
			first: 0,
			second: { direction: 'column', first: 1, second: 2 },
		});

		const again = [pane('x'), pane('y'), pane('z')];

		expect(layoutFrom(saved.layout, again)).toStrictEqual({
			direction: 'row',
			first: 'x',
			second: { direction: 'column', first: 'y', second: 'z' },
		});
	});

	test('a layout that is not about those panes is not taken', () => {
		expect(
			layoutFrom({ direction: 'row', first: 0, second: 3 }, [
				pane('x'),
				pane('y'),
			]),
		).toBeUndefined();
		expect(
			readSession({
				version: 1,
				tabs: [
					{
						layout: { direction: 'row', first: 0, second: 0 },
						panes: [{ title: 'a' }, { title: 'b' }],
					},
				],
			})?.tabs[0].layout,
		).toBeUndefined();
	});

	test('the icon of a group is kept, and goes with a tab to another window', () => {
		const workspace = updateGroup(
			groupTab(openTab(EMPTY_WORKSPACE, pane('a')), 'a', {
				id: 'g',
				color: 'green',
				name: 'Work',
			}),
			'g',
			{ icon: 'letters:Wk' },
		);

		expect(
			readSession(structuredClone(saveSession(workspace)))?.groups[0]
				.icon,
		).toBe('letters:Wk');

		const transfer = readTransfer(
			structuredClone(exportTab(workspace, 'a')),
		)!;

		expect(
			importTab(EMPTY_WORKSPACE, transfer, () => crypto.randomUUID())
				.workspace.groups[0].icon,
		).toBe('letters:Wk');
	});

	test('a page keeps its pane in another window, and its address in a session', () => {
		const page: NewPane = {
			id: 'page',
			kind: 'browser',
			launch: { args: [], command: '' },
			title: 'A page',
			url: 'https://example.com/',
		};
		const workspace = splitTab(
			openTab(EMPTY_WORKSPACE, page),
			pane('b'),
			'right',
		);
		const transfer = readTransfer(
			structuredClone(exportTab(workspace, 'page')),
		)!;

		expect(
			importTab(EMPTY_WORKSPACE, transfer, () => 'new').panes.map(
				({ id }) => id,
			),
		).toStrictEqual(['page', 'new']);
		// where it is still open, it is another one
		expect(
			importTab(workspace, transfer, () => 'new').panes.map(
				({ id }) => id,
			),
		).toStrictEqual(['new', 'new']);

		const saved = saveSession(openTab(EMPTY_WORKSPACE, page));

		expect(readSession(structuredClone(saved))?.tabs[0].panes[0].url).toBe(
			'https://example.com/',
		);
		expect(
			saveSession(openTab(EMPTY_WORKSPACE, { ...page, url: '' })).tabs,
		).toStrictEqual([]);
	});

	test('a page of a session or of a window goes only to the web', () => {
		const page: NewPane = {
			id: 'page',
			kind: 'browser',
			launch: { args: [], command: '' },
			title: 'A page',
			url: 'file:///C:/secret.txt',
		};
		const workspace = openTab(EMPTY_WORKSPACE, page);

		expect(
			readTransfer(structuredClone(exportTab(workspace, 'page'))),
		).toBeUndefined();
		expect(
			readSession(structuredClone(saveSession(workspace)))?.tabs[0]
				.panes[0].url,
		).toBeUndefined();
	});

	test('a tab that moves to another window keeps how it was arranged', () => {
		const workspace = splitTab(
			openTab(EMPTY_WORKSPACE, pane('a')),
			pane('b'),
			'top',
		);
		const transfer = readTransfer(
			structuredClone(exportTab(workspace, 'a')),
		)!;
		let next = 0;
		const arrived = importTab(
			EMPTY_WORKSPACE,
			transfer,
			() => `n${next++}`,
		);

		expect(layoutOf(arrived.workspace.tabs[0])).toStrictEqual({
			direction: 'column',
			first: 'n1',
			second: 'n0',
		});
	});
});

describe('files in tabs', () => {
	const file = (id: string, path: string, isPreview: boolean): NewPane => ({
		id,
		document: { isPreview, path },
		kind: 'document',
		launch: { args: [], command: '' },
		title: path,
	});
	const panes = (workspace: Workspace) =>
		workspace.tabs.flatMap((tab) => tab.panes);

	test('a look at a file takes the pane of the look before it', () => {
		const first = openDocument(EMPTY_WORKSPACE, file('a', 'C:/a.ts', true));
		const second = openDocument(first, file('b', 'C:/b.ts', true));

		expect(panes(second)).toHaveLength(1);
		expect(panes(second)[0]).toMatchObject({
			id: 'a',
			document: { isPreview: true, path: 'C:/b.ts' },
			title: 'C:/b.ts',
		});
	});

	test('a file opened to keep has its own tab, and a look does not take it', () => {
		const kept = openDocument(EMPTY_WORKSPACE, file('a', 'C:/a.ts', false));
		const looked = openDocument(kept, file('b', 'C:/b.ts', true));

		expect(panes(looked).map(({ id }) => id)).toStrictEqual(['a', 'b']);
	});

	test('a file that is open is gone to, and a look at it is kept when asked', () => {
		const looked = openDocument(
			openTab(EMPTY_WORKSPACE, pane('t')),
			file('a', 'C:/a.ts', true),
		);
		const back = openDocument(
			focusPane(looked, 't'),
			file('x', 'C:/a.ts', false),
		);

		expect(panes(back)).toHaveLength(2);
		expect(back.activeTabId).toBe('a');
		expect(panes(back)[1].document?.isPreview).toBe(false);
	});

	test('a look with changes not saved is not taken by another file', () => {
		const looked = openDocument(
			EMPTY_WORKSPACE,
			file('a', 'C:/a.ts', true),
		);
		const dirty = updatePane(looked, 'a', { isDirty: true });

		expect(
			panes(openDocument(dirty, file('b', 'C:/b.ts', true))),
		).toHaveLength(2);
	});

	test('the session keeps the file of a document, and reads it back', () => {
		const saved = saveSession(
			openDocument(EMPTY_WORKSPACE, file('a', 'C:/repo/a.ts', false)),
		);

		expect(saved.tabs[0].panes[0].file).toBe('C:/repo/a.ts');
		expect(readSession(structuredClone(saved))?.tabs[0].panes[0].file).toBe(
			'C:/repo/a.ts',
		);
	});

	test('a draft takes the first name that is free, and is not kept for the next run', () => {
		const first = draftPath(EMPTY_WORKSPACE, 'request', 'http');

		expect(first).toBe('untitled:/request-1.http');
		expect(isDraft(first)).toBe(true);
		expect(isDraft('C:/repo/untitled.http')).toBe(false);

		const open = openDocument(
			openDocument(EMPTY_WORKSPACE, file('a', first, false)),
			file('b', 'C:/repo/a.ts', false),
		);

		expect(draftPath(open, 'request', 'http')).toBe(
			'untitled:/request-2.http',
		);
		// only the file is opened again: the draft is in none
		expect(
			saveSession(open).tabs.flatMap((tab) =>
				tab.panes.map((kept) => kept.file),
			),
		).toStrictEqual(['C:/repo/a.ts']);
	});
});

describe('a tab that goes to another window', () => {
	const ids = () => {
		let next = 0;

		return () => `new-${++next}`;
	};

	test('leaves with its look, its panes and its group, and arrives with new ids', () => {
		const split = splitTab(openTab(EMPTY_WORKSPACE, pane('a')), pane('b'));
		const grouped = groupTab(
			styleTab(split, 'a', { color: 'green', name: 'api' }),
			'a',
			{ id: 'g', color: 'blue', name: 'work' },
		);
		const transfer = exportTab(zoomPane(grouped, 'b'), 'a');

		expect(transfer).toMatchObject({
			active: 1,
			group: { color: 'blue', name: 'work' },
			look: { color: 'green', name: 'api' },
			zoomed: 1,
		});

		const there = openTab(EMPTY_WORKSPACE, pane('a'));
		const { panes, workspace } = importTab(
			there,
			readTransfer(structuredClone(transfer))!,
			ids(),
		);
		const [, arrived] = workspace.tabs;

		// the window it arrives in had a pane with the same id
		expect(panes.map(({ id }) => id)).toStrictEqual(['new-1', 'new-2']);
		expect(arrived).toMatchObject({
			activePaneId: 'new-2',
			id: 'new-1',
			zoomedPaneId: 'new-2',
			color: 'green',
			name: 'api',
		});
		expect(workspace.activeTabId).toBe('new-1');
		expect(workspace.groups).toMatchObject([
			{ color: 'blue', name: 'work' },
		]);
		expect(arrived.groupId).toBe(workspace.groups[0].id);
	});

	test('joins the group of the same name and colour, and opens it', () => {
		const here = updateGroup(
			groupTab(openTab(EMPTY_WORKSPACE, pane('a')), 'a', {
				id: 'g',
				color: 'blue',
				name: 'work',
			}),
			'g',
			{ collapsed: true },
		);
		const { workspace } = importTab(
			here,
			{
				active: 0,
				group: { color: 'blue', name: 'work' },
				look: {},
				panes: [{ ...pane('x') }],
			},
			ids(),
		);

		expect(workspace.groups).toHaveLength(1);
		expect(workspace.groups[0].collapsed).toBe(false);
		expect(workspace.tabs.map(({ groupId }) => groupId)).toStrictEqual([
			'g',
			'g',
		]);
	});

	test('the first pane of a tab, given a tab of its own, leaves two tabs that can be told apart', () => {
		const split = splitTab(openTab(EMPTY_WORKSPACE, pane('a')), pane('b'));
		const popped = popPane(split, 'a');
		const names = popped.tabs.map(({ id }) => id);

		const panesOf = (workspace: Workspace) =>
			workspace.tabs.map((tab) =>
				tab.panes.map(({ id }) => id).join('+'),
			);

		expect(new Set(names).size).toBe(2);
		expect(panesOf(popped)).toStrictEqual(['b', 'a']);
		// the new one is the current one, and is closed by its name alone
		expect(activePane(popped)?.id).toBe('a');
		expect(
			panesOf(closeTab(popped, popped.activeTabId ?? '')),
		).toStrictEqual(['b']);
		// the other pane keeps the name of always
		expect(popPane(split, 'b').tabs.map(({ id }) => id)).toStrictEqual([
			'a',
			'b',
		]);
	});

	test('a terminal that ended starts again in its place, as a new one', () => {
		const split = splitTab(openTab(EMPTY_WORKSPACE, pane('a')), pane('b'));
		const ended = updatePane(split, 'b', { exitCode: 1 });
		const again = restartPane(ended, 'b', 'c');
		const [tab] = again.tabs;

		expect(tab.panes.map(({ id }) => id)).toStrictEqual(['a', 'c']);
		expect(tab.panes[1].exitCode).toBeUndefined();
		expect(tab.activePaneId).toBe('c');
		expect(JSON.stringify(layoutOf(tab))).not.toContain('"b"');
		// one that still runs is left alone
		expect(restartPane(ended, 'a', 'd')).toBe(ended);
	});

	test('a shell takes the place of an agent that ended, in its tab', () => {
		const agent = {
			...pane('b'),
			agent: { harnessId: 'h', id: 'x', providerId: 'claude', reportsState: true },
			kind: 'agent' as const,
		};
		const split = splitTab(openTab(EMPTY_WORKSPACE, pane('a')), agent);
		const left = shellInPlace(split, 'b', pane('c'));
		const [tab] = left.tabs;

		expect(tab.panes.map(({ id }) => id)).toStrictEqual(['a', 'c']);
		expect(tab.panes[1].kind).toBe('terminal');
		expect(tab.panes[1].agent).toBeUndefined();
		expect(tab.activePaneId).toBe('c');
		expect(JSON.stringify(layoutOf(tab))).not.toContain('"b"');
		// a terminal is not taken the place of
		expect(shellInPlace(split, 'a', pane('d'))).toBe(split);
	});

	test('telling a pane what it already is gives the same tabs', () => {
		const workspace = openTab(
			openTab(EMPTY_WORKSPACE, pane('a')),
			pane('b'),
		);
		const named = updatePane(workspace, 'a', { cwd: '/x', title: 'a' });

		expect(named).not.toBe(workspace);
		expect(updatePane(named, 'a', { cwd: '/x', title: 'a' })).toBe(named);
		expect(updatePane(named, 'nope', { title: 'x' })).toBe(named);
		// the pane with the keyboard is gone to again
		expect(focusPane(named, 'b')).toBe(named);
		expect(focusPane(named, 'a')).not.toBe(named);
	});

	test('what Claude proposes stays in its window, and the rest of the tab goes', () => {
		const proposal = { ...pane('p'), kind: 'proposal' as const };
		const workspace: Workspace = {
			...EMPTY_WORKSPACE,
			activeTabId: 'a',
			tabs: [
				{
					activePaneId: 'p',
					id: 'a',
					panes: [pane('a'), proposal, pane('b')],
				},
			],
		};
		const transfer = exportTab(workspace, 'a');

		expect(transfer?.panes.map(({ id }) => id)).toStrictEqual(['a', 'b']);
		// the one that was on show stays behind: the first of the rest is
		expect(transfer?.active).toBe(0);
		// a tab that is only a proposal does not leave
		expect(
			exportTab(
				{
					...workspace,
					tabs: [{ activePaneId: 'p', id: 'p', panes: [proposal] }],
				},
				'p',
			),
		).toBeUndefined();
	});

	test('a pane a window cannot hold is left out, and the rest of the tab arrives', () => {
		const arrived = readTransfer({
			active: 1,
			panes: [pane('a'), { ...pane('p'), kind: 'proposal' }, pane('b')],
			zoomed: 2,
		});

		expect(arrived?.panes.map(({ id }) => id)).toStrictEqual(['a', 'b']);
		expect(arrived?.active).toBe(0);
		expect(arrived?.zoomed).toBeUndefined();
	});

	test('what is not a tab is not taken', () => {
		expect(exportTab(EMPTY_WORKSPACE, 'nope')).toBeUndefined();
		expect(readTransfer(null)).toBeUndefined();
		expect(readTransfer({ panes: [] })).toBeUndefined();
		expect(readTransfer({ panes: [{ title: 'x' }] })).toBeUndefined();
		expect(
			readTransfer({ look: { color: 'nope' }, panes: [pane('a')] }),
		).toMatchObject({ active: 0, look: { color: undefined } });
	});
});
