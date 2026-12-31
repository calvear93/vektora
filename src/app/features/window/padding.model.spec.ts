import { describe, expect, test } from 'vitest';
import {
	DEFAULT_PADDING,
	PADDING_RANGE,
	readPadding,
} from './padding.model.ts';

describe('readPadding', () => {
	test('keeps what is asked within its range', () => {
		expect(readPadding(12)).toBe(12);
		expect(readPadding(0)).toBe(0);
		expect(readPadding(-4)).toBe(PADDING_RANGE.min);
		expect(readPadding(400)).toBe(PADDING_RANGE.max);
		expect(readPadding(7.6)).toBe(8);
	});

	test('what is no number is the usual room', () => {
		expect(readPadding(undefined)).toBe(DEFAULT_PADDING);
		expect(readPadding('12')).toBe(DEFAULT_PADDING);
		expect(readPadding(Number.NaN)).toBe(DEFAULT_PADDING);
	});
});
