import { describe, expect, test } from 'vitest';
import { readSwitcher, stepOf } from './switcher-look.model.ts';

describe('switcher look', () => {
	// tests
	test('is tiles until the settings say otherwise', () => {
		const usual = {
			doing: true,
			folder: true,
			icon: 'medium',
			style: 'tiles',
		};

		expect(readSwitcher(undefined)).toStrictEqual(usual);
		expect(readSwitcher({ icon: 'huge', style: 'carousel' })).toStrictEqual(
			usual,
		);
		expect(
			readSwitcher({ doing: false, icon: 'large', style: 'list' }),
		).toStrictEqual({
			...usual,
			doing: false,
			icon: 'large',
			style: 'list',
		});
	});

	test('up and down go to the row beside, when there is one', () => {
		const tiles = [10, 10, 10, 90, 90];

		expect(stepOf('ArrowDown', tiles)).toBe(3);
		expect(stepOf('ArrowUp', tiles)).toBe(-3);
		expect(stepOf('ArrowRight', tiles)).toBe(1);
		expect(stepOf('ArrowDown', [10, 10])).toBe(1);
		expect(stepOf('ArrowDown', [10, 50, 90])).toBe(1);
		expect(stepOf('Tab', tiles)).toBeUndefined();
	});
});
