import { describe, expect, test } from 'vitest';
import { isAppKey, keyRole, keysOf } from './keybindings.ts';

const BINDINGS = {
	copy: 'mod+shift+c',
	fieldSelectAll: 'mod+a',
	formatDocument: 'shift+alt+f',
	newTab: 'mod+shift+t',
};

const press = (key: string, more: KeyboardEventInit) =>
	keyRole(BINDINGS, new KeyboardEvent('keydown', { key, ...more }));

describe(keyRole, () => {
	test('a shortcut is of the app; copying is told apart', () => {
		expect(press('T', { ctrlKey: true, shiftKey: true })).toBe('app');
		expect(press('C', { ctrlKey: true, shiftKey: true })).toBe('copy');
	});

	test('one of the box of Claude is of the terminal alone', () => {
		const init = { ctrlKey: true, key: 'a' };

		expect(press('a', init)).toBe('fieldSelectAll');
		expect(
			isAppKey(BINDINGS, new KeyboardEvent('keydown', init)),
		).toBeFalsy();
	});

	test('what is no shortcut is for the program', () => {
		expect(press('t', {})).toBeNull();
	});

	test('formatting too: a terminal has no document', () => {
		expect(press('F', { altKey: true, shiftKey: true })).toBeNull();
	});
});

describe('the key of the last folders in a terminal', () => {
	const press = (isAgent: boolean, recentKey?: 'always' | 'outside') =>
		keyRole(
			{ openRecent: 'mod+r' },
			new KeyboardEvent('keydown', { ctrlKey: true, key: 'r' }),
			isAgent,
			recentKey,
		);

	test.each([false, true])('with an agent in it: %s', (isAgent) => {
		expect(press(isAgent)).toBe('app');
		expect(press(isAgent, 'always')).toBe('app');
		expect(press(isAgent, 'outside')).toBeNull();
	});

	test('one that has another action first is of that one', () => {
		expect(
			keyRole(
				{ openRecent: 'mod+r', split: 'mod+r' },
				new KeyboardEvent('keydown', { ctrlKey: true, key: 'r' }),
				false,
				'outside',
			),
		).toBe('app');
	});
});

describe(keysOf, () => {
	test('to zoom in is also the key + by itself, and with Shift', () => {
		const bindings = { newTab: 'mod+shift+t', zoomIn: 'mod+=' };

		expect(keysOf(bindings, 'zoomIn')).toStrictEqual([
			'mod+=',
			'mod++',
			'shift+mod++',
		]);
		expect(keysOf(bindings, 'newTab')).toStrictEqual(['mod+shift+t']);
		expect(keysOf(bindings, 'zoomOut')).toStrictEqual([]);
		// one the person chose is the one there is
		expect(keysOf({ zoomIn: 'mod+alt+i' }, 'zoomIn')).toStrictEqual([
			'mod+alt+i',
		]);
	});

	test('a terminal leaves the key + to the app', () => {
		const plus = (more: KeyboardEventInit) =>
			keyRole(
				{ zoomIn: 'mod+=' },
				new KeyboardEvent('keydown', {
					ctrlKey: true,
					key: '+',
					...more,
				}),
			);

		expect(plus({})).toBe('app');
		expect(plus({ shiftKey: true })).toBe('app');
		expect(plus({ altKey: true })).toBeNull();
	});
});
