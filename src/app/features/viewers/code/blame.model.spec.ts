import { describe, expect, test } from 'vitest';
import { type BlamePart } from '../../git/git.model.ts';
import { freshness, hueOf, initialsOf, ownersOf } from './blame.model.ts';

const part = (line: number, count: number, hash: string | null): BlamePart => ({
	author: hash ?? '',
	count,
	hash,
	line,
	path: 'a.ts',
	previous: null,
	previousPath: null,
	subject: '',
	time: line * 100,
});
const PARTS = [part(1, 2, 'a'), part(3, 1, 'b'), part(4, 1, null)];
const TEXT = 'one\ntwo\nthree\nfour\n';

/** Who each line is of; `-` for one of nobody. */
const told = (now: string, text = TEXT, parts = PARTS) =>
	ownersOf({ parts, text }, now)
		?.map((owner) => owner?.hash ?? '-')
		.join('');

describe('who wrote each line', () => {
	test('is what git says while nothing was written since', () => {
		expect(told(TEXT)).toBe('aab-');
	});

	test('goes along with the lines as others are written or taken away', () => {
		expect(told('zero\none\ntwo\nthree\nfour\n')).toBe('-aab-');
		expect(told('one\ntwo\nnew\nnew\nthree\nfour\n')).toBe('aa--b-');
		expect(told('one\nthree\nfour\n')).toBe('ab-');
		expect(told('three\n')).toBe('b');
	});

	test('a line that says something else is of nobody, and back as it was, of its own', () => {
		expect(told('one\nTWO\nthree\nfour\n')).toBe('a-b-');
		expect(told(TEXT)).toBe('aab-');
	});

	test('takes the ends of line of Windows for the same text', () => {
		expect(told(TEXT, TEXT.replaceAll('\n', '\r\n'))).toBe('aab-');
	});

	test('tells of a file with no break at its end, and of one with nothing', () => {
		expect(told('one\ntwo\nthree\nfour', 'one\ntwo\nthree\nfour')).toBe(
			'aab-',
		);
		expect(told('', '', [])).toBe('');
	});

	test('says nothing when git read another text than the one on show', () => {
		expect(told('one\n', 'one\n')).toBeUndefined();
	});
});

test('how recent a part is goes from the oldest to the newest', () => {
	const fresh = freshness(PARTS);

	expect(fresh(PARTS[0]!)).toBe(0);
	expect(fresh(PARTS[1]!)).toBe(1);
	expect(freshness([PARTS[0]!])(PARTS[0]!)).toBe(1);
});

test('a person is told by the letters of their name, always in the same colour', () => {
	expect(initialsOf('Ana María Soto')).toBe('AS');
	expect(initialsOf('dependabot')).toBe('D');
	expect(initialsOf('')).toBe('?');
	expect(hueOf('Ana')).toBe(hueOf('Ana'));
});
