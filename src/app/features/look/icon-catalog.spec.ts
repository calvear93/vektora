import { ICON_NAMES } from '#libs/ui-core';
import { describe, expect, test } from 'vitest';
import {
	findIcons,
	ICON_CATALOG,
	ICON_CATEGORIES,
	iconLabel,
	type IconWords,
} from './icon-catalog.ts';
import more from './more-icons.words.json';

const words = more as unknown as readonly IconWords[];

const names = (...asked: Parameters<typeof findIcons>) =>
	findIcons(...asked).map(({ name }) => name);

describe('icon catalog', () => {
	// tests
	test('offers each icon of the kit once', () => {
		const all = names(undefined, '', false);

		expect(new Set(all).size).toBe(all.length);
		expect(all.every((name) => ICON_NAMES.includes(name as never))).toBe(
			true,
		);
		expect(ICON_CATEGORIES).toStrictEqual(
			expect.arrayContaining(Object.keys(ICON_CATALOG)),
		);
	});

	test('is searched in both languages, with or without accents', () => {
		expect(names(undefined, 'jeringa', false)).toStrictEqual(['syringe']);
		expect(names(undefined, 'syringe', true)).toStrictEqual(['syringe']);
		expect(names('health', 'pildora', true)).toStrictEqual(['pill']);
		expect(names('office', 'pildora', true)).toStrictEqual([]);
	});

	test('names an icon in the language asked for', () => {
		expect(iconLabel('star', true)).toBe('Estrella');
		expect(iconLabel('star', false)).toBe('Star');
		expect(iconLabel('dragon', true)).toBe('dragon');
	});

	test('offers the many beyond the catalogue, each once', () => {
		const all = names(undefined, '', true, words);

		expect(new Set(all).size).toBe(all.length);
		expect(all.length).toBeGreaterThan(1500);
		expect(
			ICON_CATEGORIES.every(
				(category) => names(category, '', true, words).length > 10,
			),
		).toBe(true);
	});

	test.each([
		['basurero', 'trash'],
		['basura', 'trash'],
		['lápiz', 'edit'],
		['pulmones', 'lungs'],
		['silla de ruedas', 'wheelchair'],
		['camion', 'truck'],
		['guitarra', 'guitar'],
		['candado', 'lock'],
		['engranaje', 'cog'],
		['pizza', 'pizza'],
		['estacionamiento', 'circle-parking'],
	])('finds «%s» in Spanish', (search, name) => {
		expect(names(undefined, search, true, words)).toContain(name);
	});

	test('gives first what is called as it was typed', () => {
		const [first, ...others] = names(undefined, 'basurero', true, words);

		expect(first).toBe('trash');
		expect(others).toContain('eraser');
	});
});
