import { describe, expect, test } from 'vitest';
import { textWidth, wrapText } from './bpmn-text.model.ts';

describe('wrapText', () => {
	test('cuts by words, with no line wider than its room', () => {
		const lines = wrapText('Review the history of the patient', 80);

		expect(lines.join(' ')).toBe('Review the history of the patient');
		expect(lines.length).toBeGreaterThan(1);
		expect(lines.every((line) => textWidth(line) <= 80)).toBe(true);
	});

	test('cuts a word that does not fit by itself, and keeps the lines of the text', () => {
		const lines = wrapText('Electroencephalography', 60);

		expect(lines.length).toBeGreaterThan(1);
		expect(lines.join('')).toBe('Electroencephalography');
		expect(wrapText('one\n\ntwo', 200)).toStrictEqual(['one', 'two']);
		expect(wrapText('  ', 200)).toStrictEqual([]);
	});

	test('ends in an ellipsis when there is no room for more lines', () => {
		const lines = wrapText('Review the history of the patient', 60, 2);

		expect(lines).toHaveLength(2);
		expect(lines[1]).toMatch(/…$/u);
		expect(textWidth(lines[1])).toBeLessThanOrEqual(60);
	});
});
