import { expect, test } from 'vitest';
import { isSensitive } from './sensitive.model.ts';

const USUAL = ['main', 'master', 'develop', 'release/*'];

test.each([
	['main', true],
	['Main', true],
	['release/2.1', true],
	['release/2026/a', true],
	['release', false],
	['maintenance', false],
	['feature/main', false],
	['', false],
	[null, false],
])('the branch %s is told: %s', (branch, isTold) => {
	expect(isSensitive(branch, USUAL)).toBe(isTold);
});

test('what a pattern has besides * is only itself', () => {
	expect(isSensitive('v1.0', ['v1.0'])).toBe(true);
	expect(isSensitive('v1x0', ['v1.0'])).toBe(false);
	expect(isSensitive('a(b', ['a(b'])).toBe(true);
	expect(isSensitive('any', ['*'])).toBe(true);
	expect(isSensitive('main', ['', '  '])).toBe(false);
	expect(isSensitive('main', [])).toBe(false);
});
