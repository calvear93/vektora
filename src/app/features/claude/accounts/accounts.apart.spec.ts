import { createStore } from 'jotai';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { type Config } from '../../../ipc/ipc.model.ts';
import { createBrowserConfig } from '../../../ipc/ipc.browser.ts';
import { configAtom } from '../../../store/config.store.ts';
import {
	agentUsageAtom,
	currentUsageAtom,
	usageOfAtom,
} from '../../usage/usage.store.ts';
import { closedTab, readHistory } from '../../workspace/tab-history.model.ts';
import {
	readSession,
	saveSession,
	type Tab,
	type Workspace,
} from '../../workspace/tabs.model.ts';
import {
	restoredPane,
	workspaceAtom,
} from '../../workspace/workspace.store.ts';

vi.mock('../../../ipc/ipc.ts', () => ({
	ipc: () => ({ window: { label: 'main' } }),
}));

const WORK = {
	id: 'work',
	color: 'blue',
	configDir: '~/.claude-work',
	label: 'Work',
};
const shell = {
	id: 'pwsh',
	args: [],
	command: 'pwsh',
	cwd: '',
	env: {},
	label: 'PowerShell',
} as never;

const tab = (id: string, accountId?: string, agentId?: string): Tab => ({
	activePaneId: id,
	id,
	panes: [
		{
			id,
			kind: agentId ? 'agent' : 'terminal',
			launch: { ...(accountId && { accountId }), args: [], command: '' },
			profileId: 'pwsh',
			title: id,
			...(agentId && {
				agent: {
					harnessId: 'h',
					id: agentId,
					providerId: 'claude',
					reportsState: true,
				},
			}),
		},
	],
});
const workspace = (...tabs: Tab[]): Workspace => ({
	activeTabId: tabs[0].id,
	groups: [],
	tabs,
});

describe('two accounts of Claude do not mix', () => {
	beforeEach(() => localStorage.clear());

	test('the limits each tells are its own', () => {
		const store = createStore();
		const config = structuredClone(createBrowserConfig()) as Config;
		const limit = (percent: number) => [
			{ id: 'five_hour', percent, resetsAt: Date.now() / 1000 + 9000 },
		];

		config.agents.accounts = [WORK];
		store.set(configAtom, config);
		store.set(
			workspaceAtom,
			workspace(tab('a', undefined, 'main-1'), tab('b', 'work', 'work-1')),
		);
		const tell = (id: string, percent: number) =>
			store.set(agentUsageAtom, {
				id,
				limits: limit(percent),
			} as never);

		tell('main-1', 10);
		tell('work-1', 80);
		// of another window: which account it is of is not known here
		tell('elsewhere', 99);

		expect(store.get(usageOfAtom)('').limits[0].percent).toBe(10);
		expect(store.get(usageOfAtom)('work').limits[0].percent).toBe(80);
		expect(store.get(currentUsageAtom).limits[0].percent).toBe(10);
	});

	test('a tab comes back with its account, in the next run and once closed', () => {
		const kept = readSession(
			JSON.parse(
				JSON.stringify(saveSession(workspace(tab('a'), tab('b', 'work')))),
			),
		)!;
		const accounts = kept.tabs.map(
			({ panes }) =>
				restoredPane([shell], undefined, panes[0])?.launch.accountId,
		);

		expect(accounts).toStrictEqual([undefined, 'work']);

		const closed = closedTab(tab('c', 'work', 'agent'), 'id', 1);
		const [entry] = readHistory(JSON.parse(JSON.stringify([closed])));

		expect(entry.tab.panes[0].accountId).toBe('work');
	});
});
