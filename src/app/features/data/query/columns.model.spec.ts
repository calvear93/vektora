import { describe, expect, test } from 'vitest';
import {
	type ColumnsLayout,
	isPlain,
	moveColumn,
	plainLayout,
	toggleColumn,
	togglePin,
} from './columns.model.ts';

const layout = (order: number[], pinned = 0): ColumnsLayout => ({
	order,
	pinned,
});

describe('the columns of a result', () => {
	test('go to another place', () => {
		expect(moveColumn(plainLayout(4), 0, 2)).toStrictEqual(
			layout([1, 2, 0, 3]),
		);
		expect(moveColumn(plainLayout(4), 3, 0)).toStrictEqual(
			layout([3, 0, 1, 2]),
		);
		expect(moveColumn(plainLayout(2), 0, 5)).toStrictEqual(plainLayout(2));
	});

	test('among the ones that stay, one more stays; out of there, one less', () => {
		expect(moveColumn(layout([0, 1, 2, 3], 2), 3, 0)).toStrictEqual(
			layout([3, 0, 1, 2], 3),
		);
		expect(moveColumn(layout([0, 1, 2, 3], 2), 0, 3)).toStrictEqual(
			layout([1, 2, 3, 0], 1),
		);
		expect(moveColumn(layout([0, 1, 2, 3], 2), 0, 1)).toStrictEqual(
			layout([1, 0, 2, 3], 2),
		);
		expect(moveColumn(layout([0, 1, 2, 3], 2), 3, 2)).toStrictEqual(
			layout([0, 1, 3, 2], 2),
		);
	});

	test('are taken away and come back to their place; one always stays', () => {
		const without = toggleColumn(plainLayout(3), 1);

		expect(without).toStrictEqual(layout([0, 2]));
		expect(toggleColumn(without, 1)).toStrictEqual(plainLayout(3));
		expect(toggleColumn(layout([2]), 2)).toStrictEqual(layout([2]));
		expect(toggleColumn(layout([0, 1, 2], 2), 0)).toStrictEqual(
			layout([1, 2], 1),
		);
	});

	test('stay at the left, and are let go', () => {
		const pinned = togglePin(plainLayout(3), 2);

		expect(pinned).toStrictEqual(layout([2, 0, 1], 1));
		expect(togglePin(pinned, 0)).toStrictEqual(layout([2, 0, 1]));
		expect(isPlain(pinned, 3)).toBe(false);
		expect(isPlain(plainLayout(3), 3)).toBe(true);
	});
});
