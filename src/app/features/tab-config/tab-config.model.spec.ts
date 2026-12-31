import { describe, expect, test } from 'vitest';
import { createBrowserConfig } from '../../ipc/ipc.browser.ts';
import { type Harness } from '../../ipc/ipc.model.ts';
import { NO_ACCESS } from '../claude/access.model.ts';
import { NO_FOLDER_START } from '../workspace/folder-start.model.ts';
import { type Pane } from '../workspace/tabs.model.ts';
import {
	changedValues,
	hasLater,
	keptValues,
	lookOfValues,
	placeOf,
	tabValues,
} from './tab-config.model.ts';

const harness = {
	id: '~/h/Reviews',
	avatar: 'owl',
	color: 'pink',
	description: 'Reads changes',
	icon: '',
	mark: 'avatar',
	name: 'Reviews',
	path: 'D:/h/Reviews',
	shortcuts: [],
} as unknown as Harness;

const config = createBrowserConfig();

const kept = {
	...config,
	folderLooks: [{ color: 'blue', icon: 'star', name: 'Api', path: 'D:/api' }],
	agents: {
		...config.agents,
		access: { 'D:\\api': { ...NO_ACCESS, mode: 'default' } },
		starts: { 'D:/api': { ...NO_FOLDER_START, model: 'opus' } },
	},
};

const pane = (more: Partial<Pane>) =>
	({ launch: { args: [], command: '', cwd: 'D:/h/Reviews' }, ...more }) as Pane;

describe('what is set of a route or of an agent', () => {
	// tests
	test('an agent is told by its harness, wherever its terminal goes', () => {
		const agent = {
			harnessId: harness.id,
			id: 'a',
			providerId: 'claude',
			reportsState: true,
		};

		expect(placeOf(pane({ agent, cwd: 'D:/api' }), [harness])).toEqual({
			harness,
			path: harness.path,
		});
		expect(placeOf(pane({ cwd: 'D:/api' }), [harness])?.path).toBe(
			'D:/api',
		);
		// a terminal in the folder of a harness is of it too
		expect(placeOf(pane({ cwd: 'd:\\h\\reviews\\' }), [harness])).toEqual({
			harness,
			path: harness.path,
		});
		expect(placeOf(pane({ cwd: '\\\\other\\share' }), [])).toBeUndefined();
	});

	test('what is kept is read from where each thing is', () => {
		expect(keptValues(kept, 'D:/api')).toMatchObject({
			color: 'blue',
			icon: 'star',
			mark: 'icon',
			mode: 'manual',
			model: 'opus',
			name: 'Api',
		});
		expect(keptValues(kept, harness.path, harness)).toMatchObject({
			avatar: 'owl',
			mark: 'avatar',
			model: '',
			name: 'Reviews',
		});
	});

	test('only what a tab has of its own is a change', () => {
		const route = keptValues(kept, 'D:/api');
		const same = { color: 'blue', icon: 'star', name: 'Api' } as const;

		expect(changedValues(tabValues(same, false), route)).toEqual({});
		expect(
			changedValues(
				tabValues({ ...same, name: 'Mine' }, false, { model: 'haiku' }),
				route,
			),
		).toEqual({ model: 'haiku', name: 'Mine' });

		// the tab of an agent with nothing of its own is as its harness says
		const agent = keptValues(kept, harness.path, harness);

		expect(changedValues(tabValues({}, true), agent)).toEqual({});
		expect(changedValues(tabValues({ icon: 'star' }, true), agent)).toEqual(
			{ icon: 'star', mark: 'icon' },
		);
	});

	test('some of it is only for what is opened later', () => {
		expect(hasLater({ model: 'opus', name: 'Api' })).toBe(false);
		expect(hasLater({ account: 'work' })).toBe(true);
	});

	test('an avatar with none chosen is the automatic one', () => {
		const look = { avatar: '', color: '', icon: 'star', name: '' };

		expect(lookOfValues({ ...look, mark: 'avatar' }).avatar).toBe('auto');
		expect(lookOfValues({ ...look, mark: 'icon' }).avatar).toBeUndefined();
	});
});
