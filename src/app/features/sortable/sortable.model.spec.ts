import { describe, expect, test } from 'vitest';
import { inOrder, shift } from './sortable.model.ts';

describe('a list the person orders', () => {
	const ids = ['a', 'b', 'c', 'd'];

	test('nothing moves for an id that is not in it', () => {
		expect(shift(ids, 'x', 2)).toBe(ids);
		expect(shift([], 'x', 1)).toStrictEqual([]);
	});

	test('a step stops at the ends', () => {
		expect(shift(ids, 'b', 1)).toStrictEqual(['a', 'c', 'b', 'd']);
		expect(shift(ids, 'b', -1)).toStrictEqual(['b', 'a', 'c', 'd']);
		expect(shift(ids, 'a', -1)).toBe(ids);
		expect(shift(ids, 'd', 1)).toBe(ids);
	});

	test('what the order does not name goes after, as it came', () => {
		const items = ids.map((id) => ({ id }));

		expect(
			inOrder(items, ['d', 'gone', 'b']).map(({ id }) => id),
		).toStrictEqual(['d', 'b', 'a', 'c']);
	});
});
