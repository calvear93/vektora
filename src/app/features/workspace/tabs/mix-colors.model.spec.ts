import { describe, expect, test } from 'vitest';
import { mixColors } from './mix-colors.model.ts';
import { PALETTE } from './tab-color.model.ts';

describe('colours by chance', () => {
	/** The same numbers each time, told apart by the seed. */
	const chance = (seed: number) => () => {
		seed = (seed * 16_807) % 2_147_483_647;

		return seed / 2_147_483_647;
	};
	const place = (color: string) =>
		PALETTE.indexOf(color as (typeof PALETTE)[number]);

	// tests
	test('none comes twice until all have come', () => {
		for (let seed = 1; seed < 50; seed += 1) {
			const colors = mixColors(20, chance(seed));

			expect(colors).toHaveLength(20);
			expect(new Set(colors.slice(0, 16)).size).toBe(16);
		}
	});

	test('two side by side are not alike', () => {
		for (let seed = 1; seed < 50; seed += 1) {
			const places = mixColors(8, chance(seed)).map(place);

			for (const [at, one] of places.entries()) {
				if (at === 0) continue;

				const steps = Math.abs(one - places[at - 1]!);

				expect(Math.min(steps, 16 - steps)).toBeGreaterThanOrEqual(3);
			}
		}
	});

	test('no tab, no colour', () => {
		expect(mixColors(0)).toStrictEqual([]);
	});
});
