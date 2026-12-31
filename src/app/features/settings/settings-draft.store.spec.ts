import { getThemeDraft, getThemeSnapshot, setTheme } from '#libs/ui-core';
import { createStore } from 'jotai';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { type ClaudeOptions, type Config } from '../../ipc/ipc.model.ts';
import { configAtom, updateDraftAtom } from '../../store/config.store.ts';
import {
	applySettingsAtom,
	claudeDraftsAtom,
	closeSettingsAtom,
	closingAtom,
	discardSettingsAtom,
	hasPendingAtom,
	settingsOpenAtom,
} from './settings-draft.store.ts';

const core = vi.hoisted(() => ({
	config: [] as unknown[],
	failing: '',
	options: [] as string[],
}));

vi.mock('../../ipc/ipc.ts', () => ({
	ipc: () => ({
		configSet: (config: unknown) => {
			core.config.push(config);

			return Promise.resolve();
		},
		schedule: {
			info: () => Promise.resolve({}),
			runs: () => Promise.resolve([]),
		},
		claude: {
			options: () => Promise.resolve({ stamp: 'now', values: {} }),
			setOptions: (_changes: unknown, _stamp: string, id = '') => {
				if (id === core.failing)
					return Promise.reject(new Error('it changed'));

				core.options.push(id);

				return Promise.resolve({ stamp: 'new', values: {} });
			},
		},
	}),
}));

const draft = {
	changes: { model: 'opus' },
	read: { path: '', problem: '', stamp: 'old', values: {} } as ClaudeOptions,
};

const opened = () => {
	const store = createStore();

	store.set(configAtom, { language: '' } as unknown as Config);
	store.set(settingsOpenAtom, true);

	return store;
};

describe('the settings that wait to be applied', () => {
	beforeEach(() => {
		core.config.length = 0;
		core.options.length = 0;
		core.failing = 'none';
		localStorage.clear();
		setTheme('light');
	});

	test('one apply writes the app, the look and every account of Claude', async () => {
		const store = opened();

		await store.set(updateDraftAtom, (config) => ({
			...config,
			language: 'es',
		}));
		setTheme('dark');
		store.set(claudeDraftsAtom, { '': draft, work: draft });

		// it is chosen, and the page stays as it was
		expect(getThemeDraft().theme).toBe('dark');
		expect(getThemeSnapshot().theme).toBe('light');
		expect(localStorage.getItem('ui.theme')).toBe('light');
		expect(core.config).toStrictEqual([]);

		await expect(store.set(applySettingsAtom)).resolves.toStrictEqual({
			hasClaude: true,
			problems: [],
		});
		expect(core.config).toStrictEqual([{ language: 'es' }]);
		expect(core.options).toStrictEqual(['', 'work']);
		expect(localStorage.getItem('ui.theme')).toBe('dark');
		expect(store.set(hasPendingAtom)).toBe(false);
		store.set(settingsOpenAtom, false);
	});

	test('a part that fails stays to be applied, and the rest is', async () => {
		const store = opened();

		core.failing = 'work';
		store.set(claudeDraftsAtom, { '': draft, work: draft });

		const { problems } = await store.set(applySettingsAtom);

		expect(problems).toHaveLength(1);
		expect(store.get(claudeDraftsAtom)['']?.changes).toStrictEqual({});
		expect(store.get(claudeDraftsAtom)['work']).toMatchObject({
			changes: draft.changes,
			read: { stamp: 'now' },
		});
		store.set(settingsOpenAtom, false);
	});

	test('discarding puts back what there was', async () => {
		const store = opened();

		await store.set(updateDraftAtom, () => ({}) as Config);
		setTheme('dark');
		store.set(claudeDraftsAtom, { '': draft });
		store.set(discardSettingsAtom);

		expect(store.get(configAtom)).toStrictEqual({ language: '' });
		expect(getThemeDraft().theme).toBe('light');
		expect(store.set(hasPendingAtom)).toBe(false);
		store.set(settingsOpenAtom, false);
	});

	test('they close at once with nothing left, and ask otherwise', async () => {
		const store = opened();

		await expect(store.set(closeSettingsAtom)).resolves.toBe(true);
		expect(store.get(settingsOpenAtom)).toBe(false);

		store.set(settingsOpenAtom, true);
		store.set(claudeDraftsAtom, { '': draft });

		const isClosed = store.set(closeSettingsAtom);

		store.get(closingAtom)?.(false);

		await expect(isClosed).resolves.toBe(false);
		expect(store.get(settingsOpenAtom)).toBe(true);
		store.set(settingsOpenAtom, false);
	});
});
