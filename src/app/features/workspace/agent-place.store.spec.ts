import { createStore } from 'jotai';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { createBrowserConfig } from '../../ipc/ipc.browser.ts';
import { configAtom } from '../../store/config.store.ts';
import { type NewPane } from './tabs.model.ts';
import {
	agentInPlaceAtom,
	closePaneAtom,
	dropKeptShellsAtom,
	keptShellsAtom,
	openPaneAtom,
	prepareShellAtom,
	shellAfterAgentAtom,
	spareShellAtom,
	workspaceAtom,
} from './workspace.store.ts';

const { ended, running } = vi.hoisted(() => ({
	ended: [] as string[],
	running: new Set<string>(),
}));

vi.mock('../terminal/terminal.registry.ts', async (original) => ({
	...(await original<object>()),
	disposeSession: (id: string) => {
		running.delete(id);
		ended.push(id);
	},
	getSession: (id: string) => (running.has(id) ? { pty: 1 } : undefined),
}));

const pane = (id: string, kind: 'agent' | 'terminal'): NewPane => ({
	id,
	cwd: 'D:/api',
	kind,
	launch: { args: [], command: 'sh', cwd: 'D:/api' },
	title: id,
});

const opened = (first: NewPane) => {
	const store = createStore();
	const config = createBrowserConfig();

	store.set(configAtom, {
		...config,
		agents: { ...config.agents, shellAfterExit: true },
	});
	store.set(openPaneAtom, first);
	running.add(first.id);

	return store;
};

const panesOf = (store: ReturnType<typeof createStore>) =>
	store
		.get(workspaceAtom)
		.tabs.flatMap(({ panes }) => panes.map(({ id }) => id));

describe('an agent in the place of a terminal', () => {
	// hooks
	beforeEach(() => {
		ended.length = 0;
		running.clear();
	});

	// tests
	test('its shell waits behind it, and is back when it ends', () => {
		const store = opened(pane('shell', 'terminal'));

		store.set(agentInPlaceAtom, {
			agent: pane('claude', 'agent'),
			isEnded: false,
			paneId: 'shell',
		});

		expect(panesOf(store)).toStrictEqual(['claude']);
		expect(ended).toStrictEqual([]);
		expect(store.set(shellAfterAgentAtom, 'claude')).toBe(true);
		expect(panesOf(store)).toStrictEqual(['shell']);
		expect(ended).toStrictEqual(['claude']);
		expect(store.get(keptShellsAtom)).toStrictEqual({});
	});

	test('another agent keeps the shell that was behind the first', () => {
		const store = opened(pane('shell', 'terminal'));

		for (const [id, paneId] of [
			['one', 'shell'],
			['two', 'one'],
		])
			store.set(agentInPlaceAtom, {
				agent: pane(id, 'agent'),
				isEnded: false,
				paneId,
			});

		expect(panesOf(store)).toStrictEqual(['two']);
		expect(ended).toStrictEqual(['one']);
		expect(store.get(keptShellsAtom)).toHaveProperty('two.id', 'shell');
	});

	test('a terminal with Claude at work in it ends', () => {
		const store = opened(pane('shell', 'terminal'));

		store.set(agentInPlaceAtom, {
			agent: pane('claude', 'agent'),
			isEnded: true,
			paneId: 'shell',
		});

		expect(ended).toStrictEqual(['shell']);
		expect(store.get(keptShellsAtom)).toStrictEqual({});
	});

	test('closed with its agent, the shell ends too', () => {
		const store = opened(pane('shell', 'terminal'));

		store.set(agentInPlaceAtom, {
			agent: pane('claude', 'agent'),
			isEnded: false,
			paneId: 'shell',
		});
		store.set(closePaneAtom, 'claude', true);
		store.set(dropKeptShellsAtom);

		expect(ended).toContain('shell');
	});
});

describe('the shell that waits', () => {
	// hooks
	beforeEach(() => {
		ended.length = 0;
		running.clear();
	});

	// tests
	test('it takes the place of the agent it is behind', () => {
		const store = opened(pane('claude', 'agent'));

		store.set(prepareShellAtom, 'claude');

		const id = store.get(spareShellAtom)?.pane.id ?? '';

		running.add(id);
		store.set(shellAfterAgentAtom, 'claude');

		expect(panesOf(store)).toStrictEqual([id]);
		expect(store.get(spareShellAtom)).toBeNull();
	});

	test('one that did not start is not given: a new one is', () => {
		const store = opened(pane('claude', 'agent'));

		store.set(prepareShellAtom, 'claude');

		const id = store.get(spareShellAtom)?.pane.id;

		store.set(shellAfterAgentAtom, 'claude');

		expect(panesOf(store)).toHaveLength(1);
		expect(panesOf(store)).not.toContain(id);
	});

	test('the same one serves another agent of the folder', () => {
		const store = opened(pane('claude', 'agent'));

		store.set(openPaneAtom, pane('other', 'agent'));
		store.set(prepareShellAtom, 'claude');

		const id = store.get(spareShellAtom)?.pane.id ?? '';

		running.add(id);
		store.set(prepareShellAtom, 'other');

		expect(store.get(spareShellAtom)).toMatchObject({
			behind: 'other',
			pane: { id },
		});
		expect(ended).toStrictEqual([]);
	});
});
