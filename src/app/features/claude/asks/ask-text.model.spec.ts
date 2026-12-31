import { describe, expect, test } from 'vitest';
import { askTextSize } from './ask-text.model.ts';

describe('the text of what Claude asks', () => {
	test('is as large as the terminal it is over', () => {
		expect(askTextSize(13)).toBe(13);
		expect(askTextSize(14)).toBe(14);
		expect(askTextSize(13.4)).toBe(13);
	});

	test('is never smaller or larger than prose is read at', () => {
		expect(askTextSize(8)).toBe(12);
		expect(askTextSize(22)).toBe(15);
		expect(askTextSize(Number.NaN)).toBe(13);
	});
});
