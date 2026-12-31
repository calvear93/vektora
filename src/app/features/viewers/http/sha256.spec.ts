import { createHash } from 'node:crypto';
import { expect, test } from 'vitest';
import { sha256 } from './sha256.ts';

test('it is the one everybody else computes, at every length of a block', () => {
	const texts = [
		'',
		'abc',
		'ñandú 🩺',
		...Array.from({ length: 140 }, (_, length) => 'x7'.repeat(length)),
	];

	for (const text of texts)
		expect(sha256(text)).toBe(
			createHash('sha256').update(text).digest('hex'),
		);
});
