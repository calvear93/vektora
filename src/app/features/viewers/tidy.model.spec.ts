import { describe, expect, test } from 'vitest';
import { tidied } from './tidy.model.ts';

const NONE = {
	insertFinalNewline: false,
	trimFinalNewlines: false,
	trimTrailingWhitespace: false,
};
const ALL = {
	insertFinalNewline: true,
	trimFinalNewlines: true,
	trimTrailingWhitespace: true,
};
const at = (path = 'a.ts', line?: number) => ({ line, path });

describe('a text that is saved', () => {
	test('is written as it is while nothing is asked for', () => {
		expect(tidied('a  \n\n\n', NONE, at())).toBe('a  \n\n\n');
	});

	test('has no spaces at the end of its lines, one break at its end', () => {
		expect(tidied('a  \n\tb\t\n\n\n', ALL, at())).toBe('a\n\tb\n');
		expect(tidied('a', ALL, at())).toBe('a\n');
		expect(tidied('a\n', ALL, at())).toBe('a\n');
		expect(tidied('', ALL, at())).toBe('');
	});

	test('keeps the ends of line of Windows', () => {
		expect(tidied('a \r\nb', ALL, at())).toBe('a\r\nb\r\n');
	});

	test('leaves the line of the cursor alone, and what is over it', () => {
		expect(tidied('a \n  \nb \n', ALL, at('a.ts', 2))).toBe('a\n  \nb\n');
		expect(tidied('a\n\n\n\n', ALL, at('a.ts', 4))).toBe('a\n\n\n');
	});

	test('leaves the spaces that say something', () => {
		expect(tidied('a  \nb', ALL, at('README.md'))).toBe('a  \nb\n');
	});

	test('leaves a file of rows as it is: a space is of its cell', () => {
		for (const path of ['a.csv', 'a.TSV'])
			expect(tidied('a,b \n1, \n\n\n', ALL, at(path))).toBe(
				'a,b \n1, \n\n\n',
			);
	});
});
