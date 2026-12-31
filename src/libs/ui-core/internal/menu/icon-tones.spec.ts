import { expect, test } from 'vitest';
import { menuTone } from './icon-tones.ts';

test('an icon tells the kind of its action', () => {
	expect(menuTone('play')).toBe('run');
	expect(menuTone('git-branch')).toBe('git');
	// what only moves things around stays in the ink
	expect(menuTone('copy')).toBeUndefined();
	expect(menuTone(undefined)).toBeUndefined();
});

test('an entry may say its own, or none', () => {
	expect(menuTone('cloud-download', 'open')).toBe('open');
	expect(menuTone('play', null)).toBeUndefined();
});
