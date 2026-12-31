import { createStore } from 'jotai';
import { describe, expect, test } from 'vitest';
import { closedTab, readHistory } from './tab-history.model.ts';
import {
	EMPTY_WORKSPACE,
	exportTab,
	importTab,
	type NewPane,
	openTab,
	readSession,
	readTransfer,
	saveSession,
	setStars,
	styleTab,
	type Workspace,
} from './tabs.model.ts';
import { starTabAtom, workspaceAtom } from './workspace.store.ts';

const terminal = (id: string): NewPane => ({
	id,
	kind: 'terminal',
	launch: { args: [], command: 'pwsh' },
	title: id,
});

const two = [terminal('one'), terminal('two')].reduce<Workspace>(
	(workspace, pane) => openTab(workspace, pane),
	EMPTY_WORKSPACE,
);
const starred = styleTab(two, 'one', { isStarred: true });

/** The tabs that have a star. */
const stars = ({ tabs }: Workspace) =>
	tabs.filter(({ isStarred }) => isStarred).map(({ id }) => id);

describe('the avatar of a tab', () => {
	const dressed = styleTab(two, 'one', { avatar: 'fox', icon: 'star' });

	test('is kept for the next run, and goes to another window', () => {
		const written = JSON.parse(JSON.stringify(saveSession(dressed)));

		expect(
			readSession(written)?.tabs.map(({ avatar }) => avatar),
		).toStrictEqual(['fox', undefined]);
		expect(
			readTransfer(JSON.parse(JSON.stringify(exportTab(dressed, 'one'))))
				?.look,
		).toMatchObject({ avatar: 'fox', icon: 'star' });
	});
});

describe('the star of a tab', () => {
	test('leaves its name, its place and its colour as they were', () => {
		expect(stars(starred)).toStrictEqual(['one']);
		expect(starred.tabs).toStrictEqual([
			{ ...two.tabs[0], isStarred: true },
			two.tabs[1],
		]);
	});

	test('is kept for the next run, and one of before has none', () => {
		const written = JSON.parse(JSON.stringify(saveSession(starred)));

		expect(
			readSession(written)?.tabs.map(({ isStarred }) => isStarred),
		).toStrictEqual([true, undefined]);

		written.tabs[1].isStarred = 'yes';

		expect(readSession(written)?.tabs[1].isStarred).toBeUndefined();
	});

	test('goes with it to another window', () => {
		const sent = readTransfer(
			JSON.parse(JSON.stringify(exportTab(starred, 'one'))),
		)!;

		expect(
			importTab(EMPTY_WORKSPACE, sent, () => 'new').workspace.tabs[0]
				.isStarred,
		).toBeTruthy();
	});

	test('is there when it is opened again', () => {
		const entry = closedTab(starred.tabs[0], 'entry', 1);

		expect(
			readHistory(JSON.parse(JSON.stringify([entry])))[0].tab.isStarred,
		).toBeTruthy();
	});

	test('all are taken at once, and given back', () => {
		const none = setStars(starred, []);

		expect(stars(none)).toStrictEqual([]);
		// the ones that do not change are the same
		expect(none.tabs[1]).toBe(starred.tabs[1]);
		expect(stars(setStars(none, ['one', 'gone']))).toStrictEqual(['one']);
	});

	test('with none named, it is of the current tab', () => {
		const store = createStore();

		store.set(workspaceAtom, two);
		store.set(starTabAtom);

		expect(stars(store.get(workspaceAtom))).toStrictEqual(['two']);

		store.set(starTabAtom);

		expect(stars(store.get(workspaceAtom))).toStrictEqual([]);
	});
});
