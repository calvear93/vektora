import { expect, test } from 'vitest';
import { groundAnswer } from './ground-query.model.ts';

test('the ground of the app is answered to a program that asks for it', () => {
	expect(groundAnswer('?', '#FFFFFF')).toBe(
		'\u001B]11;rgb:ffff/ffff/ffff\u001B\\',
	);
	expect(groundAnswer('?', '#0f1117')).toBe(
		'\u001B]11;rgb:0f0f/1111/1717\u001B\\',
	);
});

test('nothing is answered to what sets the colour, or without a ground', () => {
	expect(groundAnswer('#000000', '#ffffff')).toBeUndefined();
	expect(groundAnswer('rgb:00/00/00', '#ffffff')).toBeUndefined();
	expect(groundAnswer('?', '#00000000')).toBeUndefined();
	expect(groundAnswer('?', '')).toBeUndefined();
});
