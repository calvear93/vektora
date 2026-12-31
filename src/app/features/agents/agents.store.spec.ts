/* eslint-disable sonarjs/no-element-overwrite -- each is another thing that is told, in its order */
import { createStore } from 'jotai';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { type AgentSession, type Config } from '../../ipc/ipc.model.ts';
import { configAtom, updateConfigAtom } from '../../store/config.store.ts';
import {
	agentActivityAtom,
	agentPaneAtom,
	agentSessionAtom,
	agentSessionsAtom,
	leavePanesAtom,
	missedModeAtom,
	agentStateAtom,
	claudeJoinsAtom,
	claudePaneAtom,
	claudeScreenAtom,
} from './agents.store.ts';

const core = vi.hoisted(() => ({ asked: [] as string[] }));

vi.mock('../../ipc/ipc.ts', () => ({
	ipc: () => ({
		agentPrepare: ({ mode }: { mode?: string }) => {
			core.asked.push('prepare');

			if (mode)
				return Promise.resolve({
					id: 'agent',
					args: ['--permission-mode', mode],
					command: 'claude',
					cwd: 'D:/api',
					env: {},
					mode,
					panel: null,
					panelError: '',
					reportsState: true,
					title: 'api',
				});

			return Promise.reject(new Error('not here'));
		},
		configSet: ({ language }: { language: string }) => {
			core.asked.push(`save ${language}`);

			return Promise.resolve();
		},
	}),
}));

test('an agent starts once the core has the settings that were just changed', async () => {
	const store = createStore();
	const change = (language: string) =>
		store.set(updateConfigAtom, (config) => ({ ...config, language }));

	store.set(configAtom, { language: '' } as unknown as Config);
	void change('one');
	// it comes right after another: it is gathered, and not written yet
	void change('two');
	await store.set(agentPaneAtom, { harnessId: 'h', providerId: 'claude' });

	expect(core.asked).toEqual(['save one', 'save two', 'prepare']);
});

describe('what the screen of a Claude opened by hand says', () => {
	const opened = () => {
		const store = createStore();

		store.set(claudePaneAtom, { isOn: true, paneId: 'p1' });

		return {
			now: () => store.get(agentActivityAtom)['p1'],
			show: (state: 'idle' | 'waiting' | 'working') =>
				store.set(claudeScreenAtom, { paneId: 'p1', state }),
			store,
		};
	};

	test('it is what it is at, while nothing else tells it', () => {
		const { now, show, store } = opened();

		show('working');
		expect(now()).toBe('working');
		show('waiting');
		expect(now()).toBe('waiting');
		store.set(claudeScreenAtom, {
			isLeave: true,
			paneId: 'p1',
			state: 'waiting',
		});
		expect(store.get(leavePanesAtom).has('p1')).toBe(true);
		show('idle');
		expect(now()).toBe('idle');
		expect(store.get(leavePanesAtom).has('p1')).toBe(false);

		store.set(claudePaneAtom, { isOn: false, paneId: 'p1' });
		show('working');
		expect(now()).toBeUndefined();
	});

	test('one with the plugin is believed first, save when it rests', () => {
		const { now, show, store } = opened();

		store.set(agentStateAtom, { id: 'p1', state: 'waiting' });
		show('working');
		expect(now()).toBe('waiting');
		show('idle');
		expect(now()).toBe('idle');
	});

	test('one that worked and told nothing started without the plugin', () => {
		const { show, store } = opened();
		const join = () => store.get(claudeJoinsAtom).get('p1');

		show('idle');
		expect(join()).toBe('new');
		show('working');
		expect(join()).toBe('silent');
		// what it shows afterwards does not join it
		show('waiting');
		expect(join()).toBe('silent');

		store.set(agentStateAtom, { id: 'p1', state: 'working' });
		expect(join()).toBe('joined');

		store.set(claudePaneAtom, { isOn: false, paneId: 'p1' });
		expect(join()).toBeUndefined();
		store.set(claudePaneAtom, { isOn: true, paneId: 'p1' });
		expect(join()).toBe('new');
	});

	test('opened again, it may have no plugin', () => {
		const { now, show, store } = opened();

		store.set(agentStateAtom, { id: 'p1', state: 'waiting' });
		store.set(claudePaneAtom, { isOn: false, paneId: 'p1' });
		store.set(claudePaneAtom, { isOn: true, paneId: 'p1' });
		show('working');
		expect(now()).toBe('working');
	});
});

describe('what a subagent does while the person is waited for', () => {
	const busy = {
		id: 'a',
		workers: {
			event: 'busy' as const,
			worker: { id: 'w', kind: 'Explore', text: '' },
		},
	};
	const after = (tool: string | undefined) => {
		const store = createStore();

		store.set(agentStateAtom, { detail: tool, id: 'a', state: 'working' });
		store.set(agentStateAtom, {
			detail: 'May I?',
			id: 'a',
			state: 'waiting',
		});
		store.set(agentStateAtom, busy);

		return store.get(agentActivityAtom).a;
	};

	test('answers nothing of what the agent itself asks', () => {
		expect(after('Bash')).toBe('waiting');
	});

	test('is the answer when it was one of them that asked', () => {
		expect(after('Agent')).toBe('working');
		expect(after(undefined)).toBe('working');
	});
});

describe('an agent that only waits for its subagents', () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	test('is done a moment after the last one ends, unless it goes on', () => {
		vi.useFakeTimers();

		const store = createStore();
		const worker = { id: 'w', kind: 'Explore', text: '' };

		store.set(agentStateAtom, {
			id: 'a',
			state: 'working',
			workers: { event: 'left', workers: [worker] },
		});
		store.set(agentStateAtom, {
			id: 'a',
			workers: { event: 'ended', worker },
		});

		expect(store.get(agentActivityAtom).a).toBe('working');
		vi.runAllTimers();
		expect(store.get(agentActivityAtom).a).toBe('idle');
	});
});

describe('the mode an agent was asked to enter in', () => {
	const enter = async (asked: string, ...told: string[]) => {
		const store = createStore();

		store.set(configAtom, { language: '' } as unknown as Config);
		await store.set(agentPaneAtom, {
			harnessId: 'h',
			mode: asked,
			providerId: 'claude',
		});
		// it is shown before the tool says anything
		expect(store.get(agentSessionsAtom).agent.mode).toBe(asked);
		for (const mode of told)
			store.set(agentSessionAtom, {
				id: 'agent',
				effort: '',
				mode,
				model: '',
			});

		return store.get(missedModeAtom);
	};

	test('it is told when it is in another', async () => {
		await expect(enter('auto', '', 'default')).resolves.toStrictEqual({
			id: 'agent',
			asked: 'auto',
			mode: 'default',
		});
	});

	test('another model thinks as its settings say, unless the person chose it', () => {
		const store = createStore();
		const tell = (told: Partial<AgentSession>) => {
			store.set(agentSessionAtom, {
				id: 'a1',
				effort: '',
				mode: '',
				model: '',
				...told,
			});

			return store.get(agentSessionsAtom).a1?.effort;
		};

		expect(tell({ model: 'opus', savedEffort: 'medium' })).toBe('medium');
		expect(tell({ mode: 'auto' })).toBe('medium');
		expect(tell({ model: 'sonnet', savedEffort: 'high' })).toBe('high');
		// what it says it is in goes before what its settings say
		expect(tell({ effort: 'max', model: 'sonnet' })).toBe('max');
		expect(tell({ model: 'sonnet', savedEffort: 'high' })).toBe('max');

		store.set(agentSessionsAtom, {
			a1: { ...store.get(agentSessionsAtom).a1!, isEffortPicked: true },
		});
		expect(tell({ model: 'opus', savedEffort: 'medium' })).toBe('max');
	});

	test('the model it is known to start with is kept apart from what it says', () => {
		const store = createStore();
		const tell = (told: Partial<AgentSession>) => {
			store.set(agentSessionAtom, {
				id: 'a1',
				effort: '',
				mode: '',
				model: '',
				...told,
			});

			return store.get(agentSessionsAtom).a1;
		};

		expect(
			tell({ savedEffort: 'medium', savedModel: 'opus' }),
		).toMatchObject({ effort: 'medium', model: '', savedModel: 'opus' });
		expect(tell({ mode: 'plan' })).toMatchObject({ savedModel: 'opus' });
		expect(tell({ model: 'sonnet' })).toMatchObject({ model: 'sonnet' });
	});

	test('it is not when it is in it, or the person changes it later', async () => {
		await expect(enter('plan', 'plan', 'acceptEdits')).resolves.toBeNull();
		await expect(enter('manual', 'default')).resolves.toBeNull();
	});
});
