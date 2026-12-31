import { describe, expect, test } from 'vitest';
import {
	moveTool,
	orderTools,
	placeBeside,
	readToolOrders,
} from './tool-order.model.ts';

describe('the order of the buttons of a bar', () => {
	test('is the one of the app until the person moves one', () => {
		expect(orderTools(['a', 'b', 'c'], undefined)).toStrictEqual([
			'a',
			'b',
			'c',
		]);
		expect(orderTools(['a', 'b', 'c'], [])).toStrictEqual(['a', 'b', 'c']);
	});

	test('is the one the person left', () => {
		expect(orderTools(['a', 'b', 'c'], ['c', 'a', 'b'])).toStrictEqual([
			'c',
			'a',
			'b',
		]);
	});

	test('a button that is gone is left out, and a new one follows the one it follows in the app', () => {
		expect(
			orderTools(['a', 'b', 'new', 'c'], ['c', 'gone', 'b', 'a']),
		).toStrictEqual(['c', 'b', 'new', 'a']);
		expect(orderTools(['new', 'a'], ['a'])).toStrictEqual(['new', 'a']);
	});

	test('a button goes to another place, within the bar', () => {
		const ids = ['a', 'b', 'c'] as const;

		expect(moveTool(ids, 'a', 2)).toStrictEqual(['b', 'c', 'a']);
		expect(moveTool(ids, 'c', 0)).toStrictEqual(['c', 'a', 'b']);
		expect(moveTool(ids, 'a', 99)).toStrictEqual(['b', 'c', 'a']);
		// nothing to do gives the same list, so nothing is written
		expect(moveTool(ids, 'b', 1)).toBe(ids);
		expect(moveTool(ids, 'x' as 'a', 1)).toBe(ids);
	});

	test('what is kept is read whatever was written there', () => {
		expect(readToolOrders(null)).toStrictEqual({});
		expect(
			readToolOrders({ files: ['a', 3, 'b'], git: 'no' }),
		).toStrictEqual({
			files: ['a', 'b'],
		});
	});
});

test('the first button stays first while it is dragged there', () => {
	const ids = ['a', 'b', 'hidden', 'c'] as const;
	const place = (id: 'a' | 'c', before?: string) =>
		moveTool(
			ids,
			id,
			placeBeside(ids, id, before, (other) => other !== 'hidden'),
		);

	expect(place('a')).toBe(ids);
	expect(place('a', 'b')).toStrictEqual(['b', 'a', 'hidden', 'c']);
	expect(place('c')).toStrictEqual(['c', 'a', 'b', 'hidden']);
	expect(place('c', 'b')).toStrictEqual(['a', 'b', 'c', 'hidden']);
});
