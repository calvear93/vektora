import { createStore } from 'jotai';
import { describe, expect, test } from 'vitest';
import { createBrowserConfig } from '../../ipc/ipc.browser.ts';
import { type ShellProfile } from '../../ipc/ipc.model.ts';
import { configAtom } from '../../store/config.store.ts';
import {
	mixGroupColorsAtom,
	openPaneAtom,
	openTerminalAtom,
	workspaceAtom,
} from './workspace.store.ts';

const shell: ShellProfile = {
	id: 'sh',
	args: [],
	color: 'pink',
	command: 'sh',
	cwd: '',
	disabled: false,
	env: {},
	icon: 'server',
	label: 'Shell',
};

const withLooks = () => {
	const store = createStore();

	store.set(configAtom, {
		...createBrowserConfig(),
		folderLooks: [
			{ color: 'green', icon: 'letters:Ap', name: 'Api', path: 'D:/api' },
		],
	});

	return store;
};

describe('a tab opened in a folder that has a look', () => {
	// tests
	test('a terminal takes it over the one of its profile', () => {
		const store = withLooks();

		store.set(openTerminalAtom, shell, 'D:/api/src');
		expect(store.get(workspaceAtom).tabs[0]).toMatchObject({
			color: 'green',
			icon: 'letters:Ap',
			name: 'Api',
		});

		store.set(openTerminalAtom, shell, 'D:/other');
		expect(store.get(workspaceAtom).tabs[1]).toMatchObject({
			color: 'pink',
			icon: 'server',
		});
	});

	test('what is asked for by hand wins over it', () => {
		const store = withLooks();

		store.set(openTerminalAtom, shell, 'D:/api', { name: 'Build' });
		expect(store.get(workspaceAtom).tabs[0]).toMatchObject({
			color: 'green',
			name: 'Build',
		});
	});

	test('an agent takes it too, and what is not run there does not', () => {
		const store = withLooks();
		const pane = {
			cwd: 'D:/api',
			launch: { args: [], command: '' },
			title: 'one',
		};

		store.set(
			openPaneAtom,
			{ ...pane, id: 'a', kind: 'agent' },
			{ color: 'blue' },
		);
		store.set(openPaneAtom, { ...pane, id: 'b', kind: 'history' });

		const [agent, history] = store.get(workspaceAtom).tabs;

		expect(agent).toMatchObject({ color: 'green', name: 'Api' });
		expect(history!.name).toBeUndefined();
	});
});

describe('a colour by chance for the tabs of a group', () => {
	// tests
	test('only its tabs take one, and they go back', () => {
		const store = createStore();
		const pane = (id: string) => ({
			id,
			kind: 'terminal' as const,
			launch: { args: [], command: 'sh' },
			title: id,
		});

		store.set(workspaceAtom, {
			activeTabId: 'a',
			groups: [{ id: 'g', collapsed: false, color: 'blue', name: 'g' }],
			tabs: [
				{
					id: 'a',
					activePaneId: 'a',
					color: 'pink',
					groupId: 'g',
					panes: [pane('a')],
				},
				{
					id: 'b',
					activePaneId: 'b',
					groupId: 'g',
					panes: [pane('b')],
				},
				{ id: 'c', activePaneId: 'c', panes: [pane('c')] },
			],
		});

		const undo = store.set(mixGroupColorsAtom, 'g');
		const [a, b, c] = store.get(workspaceAtom).tabs;

		expect(a!.color).toMatch(/^#/u);
		expect(b!.color).toMatch(/^#/u);
		expect(a!.color).not.toBe(b!.color);
		expect(c!.color).toBeUndefined();

		undo();
		expect(
			store.get(workspaceAtom).tabs.map(({ color }) => color),
		).toStrictEqual(['pink', undefined, undefined]);
	});
});
