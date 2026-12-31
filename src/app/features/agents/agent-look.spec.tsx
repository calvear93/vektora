import { renderHook } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { type ReactNode } from 'react';
import { describe, expect, test } from 'vitest';
import { type Harness } from '../../ipc/ipc.model.ts';
import { createBrowserConfig } from '../../ipc/ipc.browser.ts';
import { configAtom } from '../../store/config.store.ts';
import {
	EMPTY_WORKSPACE,
	type Pane,
	type Tab,
} from '../workspace/tabs.model.ts';
import { workspaceAtom } from '../workspace/workspace.store.ts';
import {
	harnessOfFolder,
	harnessOfPane,
	useAgentLook,
	useTabAgentLook,
} from './agent-look.hook.ts';
import {
	agentActivityAtom,
	claudePaneAtom,
	harnessesAtom,
} from './agents.store.ts';

const harness = (path: string, avatar = '') =>
	({ id: path, avatar, name: '', path }) as Harness;
const pane = {
	cwd: 'D:\\Work\\AI.Harness.Review\\src',
	id: 'p1',
	kind: 'terminal',
	launch: {},
	title: 'zsh',
} as Pane;

const lookIn = (store: ReturnType<typeof createStore>) =>
	renderHook(() => useAgentLook(pane), {
		wrapper: ({ children }: { children: ReactNode }) => (
			<Provider store={store}>{children}</Provider>
		),
	}).result.current;

describe(harnessOfFolder, () => {
	const all = [harness('D:/Work'), harness('D:/Work/AI.Harness.Review')];

	test('the nearest one that holds the folder, however it is written', () => {
		expect(
			harnessOfFolder(all, 'd:\\work\\ai.harness.review\\src')?.path,
		).toBe('D:/Work/AI.Harness.Review');
	});

	test('a folder whose name only begins as one is not in it', () => {
		expect(
			harnessOfFolder([all[1]!], 'D:/Work/AI.Harness.Reviews'),
		).toBeUndefined();
	});
});

describe(harnessOfPane, () => {
	const all = [harness('D:/Work'), harness('D:/Work/AI.Harness.Review')];
	const started = (harnessId: string, cwd = harnessId): Pane => ({
		...pane,
		agent: {
			harnessId,
			id: 'a1',
			providerId: 'claude',
			reportsState: true,
		},
		launch: { args: [], cwd } as unknown as Pane['launch'],
	});

	test('an agent opened by its folder has the harness of that folder', () => {
		// a talk that goes on and a task tell the folder, as Windows writes it
		for (const id of [
			'D:/Work/AI.Harness.Review',
			'D:\\Work\\AI.Harness.Review',
			'd:/work/ai.harness.review/',
		])
			expect(harnessOfPane(all, started(id))).toBe(all[1]);

		// a harness that is not there any more: where it runs still tells
		expect(
			harnessOfPane(all, started('old', 'D:\\Work\\AI.Harness.Review')),
		).toBe(all[1]);
		expect(harnessOfPane(all, started('E:/else'))).toBeUndefined();
	});

	test('a terminal that does not say where it is has the one it began in', () => {
		expect(
			harnessOfPane(all, {
				...started('D:\\Work\\AI.Harness.Review'),
				agent: undefined,
				cwd: undefined,
			}),
		).toBe(all[1]);
	});
});

describe(useAgentLook, () => {
	test('a terminal is an agent only while Claude is open in it', () => {
		const store = createStore();

		expect(lookIn(store)).toBeNull();

		store.set(claudePaneAtom, { isOn: true, paneId: 'p1' });
		store.set(harnessesAtom, [
			harness('D:/Work/AI.Harness.Review', 'reviewer'),
		]);

		// nothing is told of what it does: it is not made up
		expect(lookIn(store)).toStrictEqual({
			figure: 'reviewer',
			gesture: undefined,
			status: 'running',
		});

		store.set(agentActivityAtom, { p1: 'waiting' });

		expect(lookIn(store)?.status).toBe('waiting');

		store.set(claudePaneAtom, { isOn: false, paneId: 'p1' });

		expect(lookIn(store)).toBeNull();
	});

	test('it can be turned off', () => {
		const store = createStore();

		store.set(configAtom, {
			...createBrowserConfig(),
			agents: { ...createBrowserConfig().agents, avatarInClaude: false },
		});
		store.set(claudePaneAtom, { isOn: true, paneId: 'p1' });

		expect(lookIn(store)).toBeNull();
	});
});

describe(useTabAgentLook, () => {
	/** What a tab is told by: Claude opened by hand in it, or an agent. */
	const lookFor = (
		look: Partial<Tab>,
		{
			agent,
			harnesses = [],
			isOn = true,
			claudeTabIcon = false,
		}: Partial<Pane> & {
			claudeTabIcon?: boolean;
			harnesses?: Harness[];
			isOn?: boolean;
		} = {},
	) => {
		const store = createStore();
		const config = createBrowserConfig();

		store.set(configAtom, {
			...config,
			// the one over the terminal is another thing
			agents: { ...config.agents, avatarInClaude: !claudeTabIcon },
			window: { ...config.window, claudeTabIcon },
		});
		store.set(claudePaneAtom, { isOn, paneId: 'p1' });
		store.set(harnessesAtom, harnesses);

		const tab: Tab = {
			activePaneId: 'p1',
			id: 't1',
			panes: [{ ...pane, agent }],
			...look,
		};

		store.set(workspaceAtom, { ...EMPTY_WORKSPACE, tabs: [tab] });

		return renderHook(() => useTabAgentLook(tab), {
			wrapper: ({ children }: { children: ReactNode }) => (
				<Provider store={store}>{children}</Provider>
			),
		}).result.current;
	};
	const isTold = (...args: Parameters<typeof lookFor>) =>
		lookFor(...args) !== null;

	test('a Claude opened by hand shows it only when it is asked for', () => {
		expect(isTold({})).toBe(false);
		expect(isTold({ avatar: 'auto' })).toBe(true);
		expect(isTold({}, { claudeTabIcon: true })).toBe(true);
	});

	test('an icon of its own comes before the settings, not before the tab', () => {
		expect(isTold({ icon: 'star' }, { claudeTabIcon: true })).toBe(false);
		expect(isTold({ avatar: 'fox', icon: 'star' })).toBe(true);
	});

	test('an agent of the app keeps it, unless its tab has an icon', () => {
		const agent = { harnessId: 'h', id: 'a' } as Pane['agent'];

		expect(isTold({}, { agent })).toBe(true);
		expect(isTold({ icon: 'star' }, { agent })).toBe(false);
		expect(isTold({ avatar: 'fox', icon: 'star' }, { agent })).toBe(true);
	});

	test('the avatar given to the tab is the one it is told by', () => {
		const agent = { harnessId: 'h', id: 'a' } as Pane['agent'];

		expect(lookFor({ avatar: 'fox' })?.figure).toBe('fox');
		expect(lookFor({ avatar: 'fox' }, { agent })?.figure).toBe('fox');
		expect(lookFor({ avatar: 'auto' })?.figure).toBe('general');
		expect(lookFor({ avatar: 'nothing' })?.figure).toBe('general');
	});

	test('one that was chosen shows with no Claude too, at rest', () => {
		expect(lookFor({ avatar: 'fox' }, { isOn: false })).toStrictEqual({
			figure: 'fox',
			isResting: true,
			status: 'idle',
		});
		// the automatic one is of an agent: with none there is nothing to draw
		expect(lookFor({ avatar: 'auto' }, { isOn: false })).toBeNull();
		expect(lookFor({}, { isOn: false })).toBeNull();
	});

	test('the icon of its harness tells an agent, unless its tab has a look', () => {
		const agent = { harnessId: 'h', id: 'a' } as Pane['agent'];
		const told = (mark: string) => [
			{ ...harness('h', 'reviewer'), icon: 'star', mark },
		];

		expect(isTold({}, { agent, harnesses: told('') })).toBe(false);
		expect(isTold({}, { agent, harnesses: told('icon') })).toBe(false);
		expect(lookFor({}, { agent, harnesses: told('avatar') })?.figure).toBe(
			'reviewer',
		);
		expect(
			lookFor({ avatar: 'fox' }, { agent, harnesses: told('icon') })
				?.figure,
		).toBe('fox');
	});
});
