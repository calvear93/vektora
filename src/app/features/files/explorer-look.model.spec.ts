import { describe, expect, test } from 'vitest';
import {
	branchesOf,
	EXPLORER_STYLES,
	readExplorer,
	styleOf,
} from './explorer-look.model.ts';

describe('the look of the explorer', () => {
	test('with nothing chosen it is the usual one', () => {
		expect(readExplorer()).toStrictEqual({
			arrows: 'chevron',
			folders: 'pack',
			guides: 'hover',
			icons: 'symbols',
			rows: 'roomy',
			selection: 'card',
			status: 'badge',
			tint: true,
		});
	});

	test('what is chosen stays, and what cannot be is the usual', () => {
		const look = readExplorer({
			arrows: 'plus',
			icons: '../../x',
			tint: false,
		});

		expect(look.arrows).toBe('plus');
		expect(look.icons).toBe('symbols');
		expect(look.tint).toBe(false);
	});

	test('a style is told by its parts, until one is changed', () => {
		for (const [name, look] of Object.entries(EXPLORER_STYLES)) {
			// every part of it is an option there is
			expect(readExplorer(look)).toStrictEqual(look);
			expect(styleOf(look)).toBe(name);
		}

		expect(
			styleOf({ ...EXPLORER_STYLES.classic, tint: false }),
		).toBeUndefined();
	});

	test('a branch goes on while there is another of its level', () => {
		// a, a/b, a/b/c, a/d, e
		expect(branchesOf([0, 1, 2, 1, 0])).toStrictEqual([
			[],
			[true],
			[true, false],
			[false],
			[],
		]);
		// what is inside another folder is not of its level
		expect(branchesOf([0, 1, 0, 1])).toStrictEqual([
			[],
			[false],
			[],
			[false],
		]);
	});
});
