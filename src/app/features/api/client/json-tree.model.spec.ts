import { describe, expect, test } from 'vitest';
import {
	pick,
	plainText,
	readJson,
	readPath,
	rowsOf,
	shutAtFirst,
	tableOf,
	writePath,
} from './json-tree.model.ts';

const VALUE = {
	total: 2,
	items: [
		{ id: 'a', tags: ['x'], who: { name: 'Ana' } },
		{ id: 'b', 'full name': 'Beto' },
	],
};

describe('json tree', () => {
	test('a value takes a line, and what holds others opens and closes', () => {
		const rows = rowsOf({ a: 1, b: { c: null }, d: [] }, new Set());

		expect(rows.map(({ id, kind }) => `${kind} ${id}`)).toStrictEqual([
			'open ',
			'value a',
			'open b',
			'value b.c',
			'end b/',
			'shut d',
			'end /',
		]);
	});

	test('what is shut takes a line, and says what it is of', () => {
		const rows = rowsOf(VALUE, new Set(['items[0]', 'items[1]']));

		expect(
			rows
				.filter(({ kind }) => kind === 'shut')
				.map(({ count, hint }) => [count, hint]),
		).toStrictEqual([
			[3, 'a'],
			[2, 'b'],
		]);
	});

	test('a long answer starts with the things of its lists shut', () => {
		expect(shutAtFirst(VALUE).size).toBe(0);

		const many = {
			items: Array.from({ length: 300 }, (_, id) => ({ id, on: true })),
		};
		const rows = rowsOf(many, shutAtFirst(many));

		// the list is open, and each of its things is a line
		expect(rows).toHaveLength(304);
	});

	test('a way is written and read back', () => {
		for (const steps of [
			['items', 0, 'id'],
			['full name'],
			['a', 'b-c', 3],
			['ñandú', 'ünit'],
			['with "quotes"', 1],
			[0, 'x'],
		])
			expect(readPath(writePath(steps))).toStrictEqual(steps);

		expect(readPath('$.items[*].id')).toStrictEqual(['items', '*', 'id']);
		expect(readPath("['a b']")).toStrictEqual(['a b']);
		expect(readPath('')).toStrictEqual([]);
		expect(readPath('items[')).toBeNull();
		expect(readPath('a..b')).toBeNull();
	});

	test('a way picks what is there, and where it is', () => {
		const ids = pick(VALUE, ['items', '*', 'id']);

		expect(ids.map(({ value }) => value)).toStrictEqual(['a', 'b']);
		expect(writePath(ids[1].steps)).toBe('items[1].id');
		expect(pick(VALUE, ['items', 7])).toStrictEqual([]);
		expect(pick(VALUE, ['total', 'x'])).toStrictEqual([]);
		// what an object has of its own kind is no part of it
		expect(pick(VALUE, ['constructor'])).toStrictEqual([]);
	});

	test('a table is made of the list an answer brings', () => {
		const table = tableOf(VALUE);

		expect(table?.columns).toStrictEqual([
			'id',
			'tags',
			'who',
			'full name',
		]);
		expect(table?.steps).toStrictEqual(['items']);
		expect(tableOf([{ a: 1 }])?.columns).toStrictEqual(['a']);
		expect(tableOf([1, 2])).toBeNull();
		expect(tableOf({ items: [] })).toBeNull();
		expect(tableOf('x')).toBeNull();
	});

	test('a value is copied as it is, and text that is no JSON is told', () => {
		expect(plainText('a')).toBe('a');
		expect(plainText(null)).toBe('null');
		expect(plainText({ a: 1 })).toBe('{\n  "a": 1\n}');
		expect(readJson('{')).toBeNull();
		expect(readJson('null')).toStrictEqual({ value: null });
	});

	test('a long number keeps its digits', () => {
		const id = '12345678901234567890';
		const { value } = readJson(`{"id": ${id}, "small": 1.50}`)!;

		expect(plainText(pick(value, ['id'])[0].value)).toBe(id);
		expect(plainText(value)).toContain(id);
	});
});
