import { expect, test } from 'vitest';
import { goInto, NO_FOLDERS, placeAt } from './files-trail.model.ts';

const DIRS = ['/a', '/a/b', '/a/b/c'];

test('the folder that was on show is part of the way', () => {
	const trail = goInto(goInto(NO_FOLDERS, '/a', '/a/b'), '/a/b', '/a/b/c');

	expect(trail).toStrictEqual({ at: 2, dirs: DIRS });
	expect(placeAt(trail, '/a/b/c', -1)).toBe(1);
	expect(placeAt(trail, '/a/b/c', 1)).toBeUndefined();
});

test('another way forgets what was ahead', () => {
	expect(goInto({ at: 0, dirs: DIRS }, '/a', '/z')).toStrictEqual({
		at: 1,
		dirs: ['/a', '/z'],
	});
});

test('going where it is already adds nothing', () => {
	expect(goInto({ at: 2, dirs: DIRS }, '/a/b/c', '/A/B/C/')).toStrictEqual({
		at: 2,
		dirs: DIRS,
	});
});

test('back leads to where it was when the tab took the tree elsewhere', () => {
	expect(placeAt({ at: 2, dirs: DIRS }, '/other', -1)).toBe(2);
	expect(placeAt(NO_FOLDERS, '/other', -1)).toBeUndefined();
});
