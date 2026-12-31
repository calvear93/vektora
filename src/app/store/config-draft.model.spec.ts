import { describe, expect, test } from 'vitest';
import { changedPlaces, rebased } from './config-draft.model.ts';

const written = {
	harnesses: ['a', 'b'],
	looks: { api: { color: 'red' } } as Record<string, { color: string }>,
	window: { explorer: { rows: 'roomy', tint: true }, tabs: 'rail' },
};

describe('what was changed and not written', () => {
	test('is told by its places, and a list is one value', () => {
		expect(changedPlaces(written, structuredClone(written))).toStrictEqual([]);
		expect(
			changedPlaces(written, {
				...written,
				harnesses: ['b', 'a'],
				window: {
					...written.window,
					explorer: { rows: 'compact', tint: true },
				},
			}),
		).toStrictEqual([['harnesses'], ['window', 'explorer', 'rows']]);
	});

	test('stays over what another window wrote, which stays too', () => {
		const shown = {
			...written,
			looks: {},
			window: { ...written.window, tabs: 'top' },
		};
		const next = {
			...written,
			harnesses: ['c'],
			window: {
				...written.window,
				explorer: { rows: 'normal', tint: true },
			},
		};

		expect(rebased(written, shown, next)).toStrictEqual({
			harnesses: ['c'],
			looks: {},
			window: { explorer: { rows: 'normal', tint: true }, tabs: 'top' },
		});
	});
});
