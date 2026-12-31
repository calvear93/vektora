import { describe, expect, test } from 'vitest';
import { iconOfLetters, lettersOf } from './letters.model.ts';

describe('letters in the place of an icon', () => {
	// tests
	test('they are kept as an icon, and read back', () => {
		expect(lettersOf(iconOfLetters('Ap'))).toBe('Ap');
		expect(lettersOf(iconOfLetters('a b c d'))).toBe('abc');
		expect(lettersOf(iconOfLetters('ñé'))).toBe('ñé');
	});

	test('nothing written is no icon, and an icon has no letters', () => {
		expect(iconOfLetters('  ')).toBeUndefined();
		expect(lettersOf('folder')).toBeUndefined();
		expect(lettersOf(undefined)).toBeUndefined();
	});

	test('what a file says is cut to what fits, with nothing hidden', () => {
		expect(lettersOf('letters:a\u202Ebcdefgh')).toBe('abc');
		expect(lettersOf('letters:')).toBeUndefined();
	});
});
