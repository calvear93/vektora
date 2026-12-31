import { expect, test } from 'vitest';
import { askMarginOf } from './ask-margin.model.ts';

test.each([
	['tight', 80, '0.25rem'],
	['custom', 80, '80px'],
	['custom', 9000, '320px'],
	['custom', 'wide', '32px'],
	['unknown', 80, '2rem'],
	[undefined, undefined, '2rem'],
])('the margin %s with %s pixels is %s', (padding, pixels, length) => {
	expect(askMarginOf(padding, pixels)).toBe(length);
});
