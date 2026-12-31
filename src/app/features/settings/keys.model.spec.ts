import { expect, test } from 'vitest';
import { ACTIONS } from '../shortcuts/keybindings.ts';
import { KEY_GROUPS, keysOf, sharing } from './keys.model.ts';

const NONE = {
	altKey: false,
	ctrlKey: false,
	metaKey: false,
	shiftKey: false,
};

test('what is pressed is written as a shortcut', () => {
	expect(
		keysOf({ ...NONE, ctrlKey: true, key: 'T', shiftKey: true }, false),
	).toBe('mod+shift+t');
	expect(keysOf({ ...NONE, key: '+', metaKey: true }, true)).toBe('mod++');
	expect(keysOf({ ...NONE, key: 'F5' }, false)).toBe('f5');
	expect(keysOf({ ...NONE, altKey: true, key: 'k' }, false)).toBe('alt+k');
});

test('a letter alone is none, and a key that modifies is not one yet', () => {
	expect(keysOf({ ...NONE, key: 'a' }, false)).toBeUndefined();
	expect(
		keysOf({ ...NONE, key: 'A', shiftKey: true }, false),
	).toBeUndefined();
	expect(
		keysOf({ ...NONE, ctrlKey: true, key: 'Control' }, false),
	).toBeNull();
});

test('two actions with the same keys are told, however they are written', () => {
	const bindings = {
		copy: 'shift+ctrl+c',
		newTab: 'mod+shift+c',
		paste: '',
		split: 'mod+d',
	};

	expect(sharing(bindings, 'copy', false)).toStrictEqual(['newTab']);
	expect(sharing(bindings, 'copy', true)).toStrictEqual([]);
	expect(sharing(bindings, 'paste', false)).toStrictEqual([]);
});

test('every action is in one of the groups, and in one only', () => {
	expect(Object.values(KEY_GROUPS).flat().toSorted()).toStrictEqual(
		ACTIONS.toSorted(),
	);
});
