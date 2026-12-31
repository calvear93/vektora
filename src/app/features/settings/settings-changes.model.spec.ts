import { expect, test } from 'vitest';
import { type Config } from '../../ipc/ipc.model.ts';
import {
	isChangedAt,
	valueAt,
	withDefaults,
} from './settings-changes.model.ts';

const DEFAULTS = {
	git: { sensitiveBranches: ['main', 'develop'] },
	window: { statusBar: { folder: false, zoom: 'changed' }, tabs: 'rail' },
} as unknown as Config;

const withWindow = (window: object) =>
	({ ...DEFAULTS, window: { ...DEFAULTS.window, ...window } }) as Config;

test('what is as it came is not changed, and what is not written neither', () => {
	expect(isChangedAt(DEFAULTS, DEFAULTS, 'window.tabs')).toBe(false);
	expect(
		isChangedAt(
			withWindow({ statusBar: undefined }),
			DEFAULTS,
			'window.statusBar.zoom',
		),
	).toBe(false);
});

test('a value, one inside of another and a list are told apart', () => {
	const config = {
		...withWindow({ statusBar: { folder: true, zoom: 'changed' } }),
		git: { sensitiveBranches: ['main'] },
	} as unknown as Config;

	expect(isChangedAt(config, DEFAULTS, 'window.statusBar.folder')).toBe(true);
	expect(isChangedAt(config, DEFAULTS, 'window.statusBar.zoom')).toBe(false);
	expect(isChangedAt(config, DEFAULTS, 'git.sensitiveBranches')).toBe(true);
});

test('some are put back, and the others stay as they are', () => {
	const config = withWindow({
		statusBar: { folder: true, zoom: 'always' },
		tabs: 'top',
	});
	const back = withDefaults(config, DEFAULTS, ['window.statusBar.zoom']);

	expect(valueAt(back, 'window.statusBar')).toStrictEqual({
		folder: true,
		zoom: 'changed',
	});
	expect(back.window.tabs).toBe('top');
	// what it was made from is not touched
	expect(valueAt(config, 'window.statusBar.zoom')).toBe('always');
});
