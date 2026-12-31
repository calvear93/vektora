import { describe, expect, test } from 'vitest';
import {
	assignTab,
	closeTab,
	EMPTY_WORKSPACE,
	freeTab,
	groupTab,
	type NewPane,
	openDocument,
	openTab,
	placeTab,
	readSession,
	saveSession,
	shiftTab,
	type Workspace,
} from './tabs.model.ts';

const terminal = (id: string): NewPane => ({
	id,
	kind: 'terminal',
	launch: { args: [], command: 'pwsh' },
	title: id,
});

const file = (id: string, isPreview = false): NewPane => ({
	id,
	document: { isPreview, path: `C:/work/${id}` },
	kind: 'document',
	launch: { args: [], command: '' },
	title: id,
});

/** The order of the tabs, each file after a `>`. */
const order = ({ tabs }: Workspace) =>
	tabs.map(({ id, parentId }) => (parentId ? `${parentId}>${id}` : id));

const at = (workspace: Workspace, activeTabId: string) => ({
	...workspace,
	activeTabId,
});

/** Two terminals, the first one with two files. */
const two = () => {
	const both = openTab(
		openTab(EMPTY_WORKSPACE, terminal('a')),
		terminal('b'),
	);

	return openDocument(openDocument(at(both, 'a'), file('x')), file('y'));
};

describe('files under the tab they were opened from', () => {
	test('go right after it, also when they are opened from another file', () => {
		expect(order(two())).toStrictEqual(['a', 'a>x', 'a>y', 'b']);
		expect(two().activeTabId).toBe('y');
	});

	test('with nothing else open, a file is a tab like the others', () => {
		const one = openDocument(EMPTY_WORKSPACE, file('x'));

		expect(order(openDocument(one, file('y')))).toStrictEqual(['x', 'y']);
	});

	test('a look at a file goes to the tab it is looked at from', () => {
		const looked = openDocument(two(), file('look', true));
		const again = openDocument(at(looked, 'b'), file('other', true));

		expect(order(looked)).toStrictEqual(['a', 'a>x', 'a>y', 'a>look', 'b']);
		// it takes the pane of the look before it, under the other tab
		expect(order(again)).toStrictEqual(['a', 'a>x', 'a>y', 'b', 'b>look']);
	});

	test('one that closes gives way to the one before it', () => {
		const closed = closeTab(two(), 'y');

		expect(closed.activeTabId).toBe('x');
		expect(closeTab(closed, 'x').activeTabId).toBe('a');
	});

	test('they stay when their tab closes: nothing of theirs is lost', () => {
		const closed = placeTab(closeTab(two(), 'a'), 'b', { index: 0 });

		expect(closed.tabs.map(({ id }) => id)).toStrictEqual(['b', 'x', 'y']);
	});

	test('they go where their tab goes', () => {
		expect(order(placeTab(two(), 'a', { index: 3 }))).toStrictEqual([
			'b',
			'a',
			'a>x',
			'a>y',
		]);
		expect(order(shiftTab(two(), 'a', 1))).toStrictEqual([
			'b',
			'a',
			'a>x',
			'a>y',
		]);
		expect(order(shiftTab(two(), 'b', -1))).toStrictEqual([
			'b',
			'a',
			'a>x',
			'a>y',
		]);

		const group = { id: 'g', color: 'blue', name: 'G' } as const;
		const grouped = groupTab(two(), 'a', group);

		expect(
			grouped.tabs.filter(({ groupId }) => groupId === 'g'),
		).toHaveLength(3);
		expect(
			assignTab(grouped, 'a', undefined).tabs.every(
				({ groupId }) => !groupId,
			),
		).toBe(true);
	});

	test('one is moved among them, or out of them', () => {
		expect(order(placeTab(two(), 'y', { index: 1 }))).toStrictEqual([
			'a',
			'a>y',
			'a>x',
			'b',
		]);
		expect(order(placeTab(two(), 'y', { index: 3 }))).toStrictEqual([
			'a',
			'a>x',
			'b',
			'y',
		]);
		expect(order(shiftTab(two(), 'y', -1))).toStrictEqual([
			'a',
			'a>y',
			'a>x',
			'b',
		]);
		expect(order(shiftTab(two(), 'x', -1))).toStrictEqual([
			'x',
			'a',
			'a>y',
			'b',
		]);
		expect(order(freeTab(two(), 'x'))).toStrictEqual([
			'a',
			'a>y',
			'x',
			'b',
		]);
	});

	test('a loose file can be put among the ones of a tab; a terminal cannot', () => {
		const loose = freeTab(two(), 'y');

		expect(order(placeTab(loose, 'y', { index: 1 }))).toStrictEqual([
			'a',
			'a>y',
			'a>x',
			'b',
		]);
		expect(order(placeTab(two(), 'b', { index: 2 }))).toStrictEqual([
			'a',
			'a>x',
			'a>y',
			'b',
		]);
	});

	test('it is kept for the next run', () => {
		const kept = readSession(
			JSON.parse(JSON.stringify(saveSession(two()))),
		);

		expect(
			kept?.tabs.map(({ id, parentId }) => [id, parentId]),
		).toStrictEqual([
			['a', undefined],
			['x', 'a'],
			['y', 'a'],
			['b', undefined],
		]);
	});
});
