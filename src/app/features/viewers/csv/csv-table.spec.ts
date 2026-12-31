import { describe, expect, test } from 'vitest';
import { readColumns } from './csv-table.hook.ts';
import { readSource } from './csv.source.ts';

const table = (rows: number) =>
	readSource(
		[
			'id,name',
			...Array.from({ length: rows }, (_, at) => `1,N${at + 1}`),
		].join('\n'),
		',',
	);

describe(readColumns, () => {
	test('the last rows of a long file tell how wide a column is too', () => {
		const { letters, titles } = readColumns(table(100_000), true);

		expect(titles).toEqual(['id', 'name']);
		expect(letters).toEqual([6, 'N100000'.length]);
	});

	test('a short one, or one with only its titles, is read whole', () => {
		expect(readColumns(table(3), true).letters).toEqual([6, 7]);
		expect(readColumns(table(0), true).letters).toEqual([6, 7]);
	});
});
