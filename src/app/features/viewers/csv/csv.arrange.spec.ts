import { describe, expect, test } from 'vitest';
import {
	arrangeLines,
	type Arrangement,
	columnFacts,
	countValues,
	type CsvFilter,
	summarize,
} from './csv.arrange.ts';
import { readSource, valueAt } from './csv.source.ts';

const TEXT = [
	'name;age;city;born',
	'Ángela;30;"Viña; del Mar";31/12/1993',
	'Bruno;9;;02/01/2015',
	'Carla;101;Arica;15/06/1923',
	'Diego;n/a;Arica;',
].join('\n');

const source = readSource(TEXT);
const factsOf = (column: number) => columnFacts(source, column, 1);
const names = (asked: Partial<Arrangement>) =>
	arrangeLines(
		source,
		1,
		{ filters: {}, search: '', sort: undefined, ...asked },
		(column) =>
			column === 1 ? { ...factsOf(1), kind: 'number' } : factsOf(column),
	)
		.map((line) => valueAt(source, line, 0)[0])
		.join('');
const where = (column: number, filter: CsvFilter) =>
	names({ filters: { [column]: filter } });

describe(arrangeLines, () => {
	test('searches every word in any cell, without minding accents', () => {
		expect(names({ search: 'vina angela' })).toBe('Á');
		expect(names({ search: 'nothing' })).toBe('');
	});

	test('sorts by what the column holds; what is not of it, after, and the empty, last', () => {
		expect(names({ sort: { column: 1, isDescending: false } })).toBe(
			'BÁCD',
		);
		expect(names({ sort: { column: 1, isDescending: true } })).toBe('CÁBD');
		expect(names({ sort: { column: 3, isDescending: false } })).toBe(
			'CÁBD',
		);
		expect(names({ sort: { column: 2, isDescending: true } })).toBe('ÁCDB');
	});

	test('filters by some values, or by what is asked of them', () => {
		expect(where(2, { kind: 'values', values: ['Arica', ''] })).toBe('BCD');
		expect(where(1, { kind: 'test', test: 'over', value: '9' })).toBe('ÁC');
		expect(where(1, { kind: 'test', test: 'is', value: '9,0' })).toBe('');
		expect(where(1, { kind: 'test', test: 'is', value: '9.0' })).toBe('B');
		expect(
			where(3, { kind: 'test', test: 'under', value: '01/01/2000' }),
		).toBe('ÁC');
		expect(where(2, { kind: 'test', test: 'empty', value: '' })).toBe('B');
		expect(where(2, { kind: 'test', test: 'starts', value: 'vina' })).toBe(
			'Á',
		);
		expect(where(0, { kind: 'test', test: 'lacks', value: 'a' })).toBe(
			'BD',
		);
	});

	test('all that is asked counts at once', () => {
		expect(
			names({
				filters: { 2: { kind: 'values', values: ['Arica'] } },
				search: 'a',
				sort: { column: 0, isDescending: true },
			}),
		).toBe('DC');
	});
});

describe(countValues, () => {
	test('tells the ones there are more of first', () => {
		expect(countValues(source, [1, 2, 3, 4], 2)).toStrictEqual([
			{ count: 2, value: 'Arica' },
			{ count: 1, value: '' },
			{ count: 1, value: 'Viña; del Mar' },
		]);
	});
});

describe(summarize, () => {
	test('tells what there is of each thing', () => {
		expect(
			summarize(source, [1, 2, 3, 4], 1, {
				...factsOf(1),
				kind: 'number',
			}),
		).toStrictEqual({
			distinct: 4,
			empty: 0,
			max: '101',
			mean: 140 / 3,
			min: '9',
			odd: 1,
			rows: 4,
			sum: 140,
		});
		expect(summarize(source, [1, 2, 3, 4], 3, factsOf(3))).toMatchObject({
			distinct: 3,
			empty: 1,
			max: '02/01/2015',
			min: '15/06/1923',
		});
	});
});
