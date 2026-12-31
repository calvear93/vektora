import { describe, expect, test } from 'vitest';
import { RECENTS_KEPT, remember } from './recents.store.ts';

describe('remember', () => {
	test('puts what was used first', () => {
		expect(remember(['a', 'b'], 'c')).toEqual(['c', 'a', 'b']);
	});

	test('keeps a folder once, whatever its case or its slashes', () => {
		expect(
			remember(['D:\\Work\\app', 'D:\\Other'], 'd:/work/app/'),
		).toEqual(['d:/work/app/', 'D:\\Other']);
	});

	test('drops what is past the last one kept', () => {
		const many = Array.from({ length: RECENTS_KEPT }, (_, at) => `f${at}`);

		const kept = remember(many, 'new');

		expect(kept).toHaveLength(RECENTS_KEPT);
		expect(kept[0]).toBe('new');
		expect(kept).not.toContain(`f${RECENTS_KEPT - 1}`);
	});
});
