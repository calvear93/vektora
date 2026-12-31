import { describe, expect, test } from 'vitest';
import {
	findFacts,
	numberValue,
	orderValue,
	PLAIN_NUMBER,
	reshapeDate,
	reshapeNumber,
} from './csv.kinds.ts';

describe(findFacts, () => {
	test.each([
		[['1', '2.5', '', '-3']],
		[['$ 10', '$20', '-$5']],
		[['10%', '2.5 %']],
	])('%j are numbers', (values) => {
		expect(findFacts(values)).toMatchObject({
			kind: 'number',
			number: PLAIN_NUMBER,
		});
	});

	test('their marks are told by the ones that leave no doubt', () => {
		expect(findFacts(['1.234,5', '10']).number).toStrictEqual({
			decimal: ',',
			thousands: '.',
		});
		expect(findFacts(['1,234.5', '1,234,567']).number).toStrictEqual({
			decimal: '.',
			thousands: ',',
		});
		expect(findFacts(['1,5']).number.decimal).toBe(',');
	});

	test.each([
		// a code with zeros before it, a RUT, a number of a card
		[['007', '012']],
		[['12.345.678-5', '7.654.321-K']],
		[['1234567890123456']],
		[['1', 'two']],
		[['1.2.3']],
		[['', ' ']],
	])('%j are a text', (values) => {
		expect(findFacts(values).kind).toBe('text');
	});

	test('dates tell how they are read, when they do', () => {
		expect(findFacts(['31/01/2024', '02/03/2024'])).toMatchObject({
			date: 'dmy',
			isAmbiguous: false,
			kind: 'date',
		});
		expect(findFacts(['01/31/2024'])).toMatchObject({
			date: 'mdy',
			kind: 'date',
		});
		expect(findFacts(['01/02/2024'])).toMatchObject({
			date: 'dmy',
			isAmbiguous: true,
		});
		expect(findFacts(['2024-01-31T10:00:00Z', '2024-02-01']).date).toBe(
			'iso',
		);
		expect(findFacts(['20240131', '20240201093000-0300'])).toMatchObject({
			date: 'compact',
			kind: 'date',
		});
		// a day there is not
		expect(findFacts(['30/02/2024']).kind).toBe('text');
	});

	test('yes and no are one or the other', () => {
		expect(findFacts(['Sí', 'no', '']).kind).toBe('boolean');
		expect(findFacts(['1', '0']).kind).toBe('number');
	});
});

describe(reshapeDate, () => {
	test('writes it another way, with its time and its zone', () => {
		expect(
			reshapeDate('20240131093005-0300', 'compact', 'dd-mm-yyyy'),
		).toBe('31-01-2024 09:30:05-03:00');
		expect(reshapeDate('31/1/2024 9:30', 'dmy', 'yyyy-mm-dd')).toBe(
			'2024-01-31 09:30',
		);
		expect(
			reshapeDate('2024-01-31T09:30:05.250+01:00', 'iso', 'yyyymmdd'),
		).toBe('20240131093005.250+0100');
		expect(reshapeDate('2024-01-05', 'iso', 'long', 'en')).toBe(
			'Jan 5, 2024',
		);
		expect(reshapeDate('5/1/98', 'mdy', 'dd/mm/yyyy')).toBe('01/05/1998');
	});

	test('what is not a date is none', () => {
		for (const text of [
			'',
			'soon',
			'31/02/2024',
			'2024-13-01',
			'1/1/2024 25:00',
		])
			expect(reshapeDate(text, 'dmy', 'yyyy-mm-dd')).toBeUndefined();
	});
});

describe(reshapeNumber, () => {
	const chilean = { decimal: ',', thousands: '.' } as const;

	test('changes its marks and none of its digits', () => {
		expect(reshapeNumber('1234567.50', PLAIN_NUMBER, chilean)).toBe(
			'1.234.567,50',
		);
		expect(reshapeNumber('-$ 1.234,5', chilean, PLAIN_NUMBER)).toBe(
			'-$ 1234.5',
		);
		expect(reshapeNumber('12,5 %', chilean, PLAIN_NUMBER)).toBe('12.5 %');
		expect(reshapeNumber('12.34,5', chilean, PLAIN_NUMBER)).toBeUndefined();
		expect(reshapeNumber('n/a', chilean, PLAIN_NUMBER)).toBeUndefined();
	});

	test('its value is told', () => {
		expect(numberValue('-1.234,5', chilean)).toBe(-1234.5);
		expect(numberValue('', chilean)).toBeNaN();
	});
});

describe(orderValue, () => {
	test('compares dates by when they were', () => {
		const facts = { ...findFacts(['31/01/2024']) };

		expect(orderValue('02/01/2024', facts)).toBeLessThan(
			orderValue('01/02/2023 10:00'.replace('2023', '2024'), facts),
		);
		expect(orderValue('x', facts)).toBeNaN();
	});
});
