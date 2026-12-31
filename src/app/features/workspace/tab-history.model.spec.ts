import { describe, expect, test } from 'vitest';
import {
	closedTab,
	HISTORY_SIZE,
	readHistory,
	remember,
} from './tab-history.model.ts';
import {
	draftPath,
	EMPTY_WORKSPACE,
	type NewPane,
	openTab,
	splitTab,
	type Tab,
} from './tabs.model.ts';

const terminal = (id: string): NewPane => ({
	id,
	cwd: `/work/${id}`,
	kind: 'terminal',
	launch: { args: ['--secret'], command: 'sh', env: { TOKEN: 'x' } },
	profileId: 'bash',
	title: id,
});
const agent: NewPane = {
	id: 'bot',
	agent: {
		harnessId: 'reviews',
		id: 'run-1',
		providerId: 'claude',
		reportsState: true,
	},
	kind: 'agent',
	launch: { args: ['--resume', 'abc'], command: 'claude' },
	title: 'Reviews',
};
const tabOf = (...panes: NewPane[]): Tab =>
	panes.reduce(
		(workspace, pane) =>
			workspace.tabs.length === 0
				? openTab(workspace, pane, { color: 'green', name: 'api' })
				: splitTab(workspace, pane),
		EMPTY_WORKSPACE,
	).tabs[0];

describe('a tab that closes', () => {
	test('is kept with its looks, its folders and how it was split', () => {
		const entry = closedTab(tabOf(terminal('a'), terminal('b')), 'one', 5);

		expect(entry).toMatchObject({ at: 5, id: 'one', title: 'api' });
		expect(entry?.tab).toMatchObject({ color: 'green', name: 'api' });
		expect(entry?.tab.panes.map(({ cwd }) => cwd)).toStrictEqual([
			'/work/a',
			'/work/b',
		]);
		expect(entry?.tab.layout).toBeDefined();
	});

	test('leaves out its arguments, its variables and its conversation', () => {
		const kept = JSON.stringify(
			closedTab(tabOf(terminal('a'), agent), 'one', 5),
		);

		expect(kept).toContain('"harnessId":"reviews"');
		expect(kept).not.toMatch(/TOKEN|abc|resume|run-1|secret/u);
	});

	test('with nothing but a draft leaves nothing', () => {
		const path = draftPath(EMPTY_WORKSPACE, 'request', 'http');

		expect(
			closedTab(
				tabOf({
					id: 'd',
					document: { isPreview: false, path },
					kind: 'document',
					launch: { args: [], command: '' },
					title: 'request',
				}),
				'one',
				5,
			),
		).toBeUndefined();
	});
});

describe('the history', () => {
	const entry = (id: string) => closedTab(tabOf(terminal('a')), id, 1)!;

	test('has the last one first, and no more than it may', () => {
		let history = [entry('0')];

		for (let index = 1; index <= HISTORY_SIZE + 3; index++)
			history = remember(history, entry(String(index)));

		expect(history).toHaveLength(HISTORY_SIZE);
		expect(history[0].id).toBe(String(HISTORY_SIZE + 3));
	});

	test('reads what it wrote, and nothing else', () => {
		const kept = remember([entry('a')], closedTab(tabOf(agent), 'b', 2)!);

		expect(
			readHistory(JSON.parse(JSON.stringify(kept))).map(({ id, tab }) => [
				id,
				tab.panes[0].agent?.harnessId,
			]),
		).toStrictEqual([
			['b', 'reviews'],
			['a', undefined],
		]);
		expect(readHistory('nothing')).toStrictEqual([]);
		expect(
			readHistory([null, 3, { id: 'x' }, { ...kept[0], tab: {} }]),
		).toStrictEqual([]);
	});
});
