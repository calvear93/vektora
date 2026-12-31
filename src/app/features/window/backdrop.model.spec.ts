import { describe, expect, test } from 'vitest';
import {
	backdropCover,
	DEFAULT_TRANSPARENCY,
	isContentBackdrop,
	DEFAULT_MENU_TRANSPARENCY,
	readMenuTransparency,
	readTransparency,
} from './backdrop.model.ts';

describe('the material of the window', () => {
	test('its transparency is kept within what can be read', () => {
		expect(readTransparency(50)).toBe(50);
		expect(readTransparency(0)).toBe(10);
		expect(readTransparency(100)).toBe(90);
		expect(readTransparency(42.4)).toBe(42);
		expect(readTransparency('half')).toBe(DEFAULT_TRANSPARENCY);
		expect(readTransparency(Number.NaN)).toBe(DEFAULT_TRANSPARENCY);
	});

	test('what is read is covered more than the bars', () => {
		expect(backdropCover(40)).toStrictEqual({
			bars: 60,
			content: 80,
			toasts: 80,
		});
		expect(backdropCover(90)).toStrictEqual({
			bars: 10,
			content: 55,
			toasts: 55,
		});
		// out of range, it is the nearest that can be read
		expect(backdropCover(0).bars).toBe(90);
	});

	test('terminals take the material only in a window made of one', () => {
		expect(isContentBackdrop('mica', true)).toBe(true);
		expect(isContentBackdrop('acrylic', false)).toBe(false);
		expect(isContentBackdrop('none', true)).toBe(false);
		expect(isContentBackdrop(undefined, true)).toBe(false);
	});
});

describe('how see-through the menus are', () => {
	test('it is kept within what can be read, and is the usual one for no number', () => {
		expect(readMenuTransparency(0)).toBe(0);
		expect(readMenuTransparency(45)).toBe(45);
		expect(readMenuTransparency(95)).toBe(60);
		expect(readMenuTransparency(-3)).toBe(0);
		expect(readMenuTransparency(undefined)).toBe(DEFAULT_MENU_TRANSPARENCY);
	});
});
