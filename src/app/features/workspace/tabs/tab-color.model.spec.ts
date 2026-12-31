import { describe, expect, test } from 'vitest';
import { isTabColor } from '../tabs.model.ts';
import { colorProps, PALETTE, readHex } from './tab-color.model.ts';

describe('tab colours', () => {
	test('a colour is read as typed: with or without #, short or long', () => {
		expect(readHex('#3B82F6')).toBe('#3b82f6');
		expect(readHex(' 3b82f6 ')).toBe('#3b82f6');
		expect(readHex('#0af')).toBe('#00aaff');
		expect(readHex('blue')).toBeUndefined();
		expect(readHex('#12345')).toBeUndefined();
		expect(readHex('#gggggg')).toBeUndefined();
	});

	test('an accent goes by name, a chosen colour by itself', () => {
		expect(colorProps(undefined)).toStrictEqual({});
		expect(colorProps('green')).toStrictEqual({ 'data-color': 'green' });
		expect(colorProps('#3b82f6')).toStrictEqual({
			'data-color': 'custom',
			style: { '--tab-color': '#3b82f6' },
		});
	});

	test('a tab keeps an accent or a colour, and nothing else', () => {
		expect(isTabColor('purple')).toBe(true);
		expect(isTabColor('#3b82f6')).toBe(true);
		expect(PALETTE.every(isTabColor)).toBe(true);
		// what could reach a style is only six digits
		expect(isTabColor('#3b82f6;background:url(x)')).toBe(false);
		expect(isTabColor('red')).toBe(false);
		expect(isTabColor(7)).toBe(false);
	});
});
