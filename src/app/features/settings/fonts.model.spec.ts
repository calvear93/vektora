import { describe, expect, test } from 'vitest';
import {
	fontNames,
	ligatureRanges,
	primaryFont,
	terminalFontOptions,
	withPrimaryFont,
} from './fonts.model.ts';

describe('fonts', () => {
	test('a list of fonts gives its names without quotes', () => {
		expect(
			fontNames('"Fira Code", \'JetBrains Mono\' , Consolas,, monospace'),
		).toStrictEqual([
			'Fira Code',
			'JetBrains Mono',
			'Consolas',
			'monospace',
		]);
		expect(primaryFont('"Fira Code", monospace')).toBe('Fira Code');
		expect(primaryFont('')).toBe('');
	});

	test('a chosen font goes first and keeps the rest as fallbacks', () => {
		expect(withPrimaryFont('Consolas, monospace', 'Fira Code')).toBe(
			'"Fira Code", "Consolas", monospace',
		);
		// chosen again, it is not listed twice
		expect(
			withPrimaryFont('"Fira Code", Consolas, monospace', 'Consolas'),
		).toBe('"Consolas", "Fira Code", monospace');
	});

	test('the options put monospace fonts first and skip an empty group', () => {
		const labels = { monospace: 'Mono', other: 'Other' };
		const fonts = [
			{ monospace: false, name: 'Arial' },
			{ monospace: true, name: 'Consolas' },
		];

		expect(terminalFontOptions(fonts, labels)).toStrictEqual([
			{
				label: 'Mono',
				options: [{ label: 'Consolas', value: 'Consolas' }],
			},
			{ label: 'Other', options: [{ label: 'Arial', value: 'Arial' }] },
		]);
		expect(terminalFontOptions(fonts.slice(0, 1), labels)).toHaveLength(1);
	});

	test('ligatures are found whole, the longest one that fits', () => {
		expect(ligatureRanges('a => b')).toStrictEqual([[2, 4]]);
		expect(ligatureRanges('x !== y != z')).toStrictEqual([
			[2, 5],
			[8, 10],
		]);
		expect(ligatureRanges('plain text')).toStrictEqual([]);
	});
});
