import { describe, expect, test } from 'vitest';
import { copyRegex } from './regex.copy.ts';
import { flagsFor, NEW_REGEX, readRegex } from './regex.model.ts';
import { parseRegex } from './regex.parse.ts';
import {
	MOST_MATCHES,
	replaceMatches,
	runRegex,
	splitByMatches,
} from './regex.run.ts';

const matchesOf = (pattern: string, text: string, flags = 'g') => {
	const answer = runRegex({ cases: [], flags, pattern, text });

	if (answer.kind !== 'done') throw new Error('it did not end well');

	return answer.matches;
};

describe(runRegex, () => {
	test('tells each match and its groups by their place', () => {
		expect(
			runRegex({
				cases: ['b1', 'x'],
				flags: 'gi',
				pattern: '(a)|b(?<n>1)',
				text: 'A b1',
			}),
		).toMatchObject({
			cases: [true, false],
			isCut: false,
			kind: 'done',
			matches: [
				{ from: 0, groups: [{ from: 0, to: 1 }, null], to: 1 },
				{ from: 2, groups: [null, { from: 3, to: 4 }], to: 4 },
			],
		});
	});

	test('without g it tells the first one, and that is not a cut', () => {
		expect(
			runRegex({ cases: [], flags: '', pattern: 'a', text: 'aa' }),
		).toMatchObject({ isCut: false, matches: [{ from: 0 }] });
	});

	test('it tells no more than what can be looked at', () => {
		const answer = runRegex({
			cases: [],
			flags: 'g',
			pattern: '',
			text: 'a'.repeat(MOST_MATCHES + 10),
		});

		expect(answer).toMatchObject({ isCut: true });
	});

	test('one that is wrong says why', () => {
		expect(
			runRegex({ cases: [], flags: 'g', pattern: 'a(/', text: '' }),
		).toStrictEqual({ kind: 'error', message: 'Unterminated group' });
	});
});

describe('what is made with the matches', () => {
	const text = 'Ana Ruiz, Luis Paz';
	const pattern = String.raw`(?<first>\w+) (\w+)`;
	const replaced = (
		replacement: string,
		engine: 'icu' | 'javascript' = 'javascript',
		from = pattern,
	) =>
		replaceMatches(text, matchesOf(from, text), {
			engine,
			names: parseRegex(from, engine).names,
			replacement,
		});

	test('JavaScript replaces as it does by itself', () => {
		for (const [from, by] of [
			[pattern, '$2 $1'],
			[pattern, '$<first>!$$ $&'],
			[pattern, '$12 $3 $0 $<none>'],
			[pattern, "[$`|$']"],
			[String.raw`(\w+)`, '$<first>'],
		])
			expect(replaced(by, 'javascript', from)).toBe(
				text.replaceAll(new RegExp(from, 'gu'), by),
			);
	});

	test('ICU has its own way, and says when it is wrong', () => {
		expect(replaced(String.raw`$2 \$${'${first}'} $0`, 'icu')).toBe(
			'Ruiz $Ana Ana Ruiz, Paz $Luis Luis Paz',
		);
		expect(replaced('$12', 'icu')).toBe('Ana2, Luis2');
		expect(replaced('$9', 'icu')).toBeUndefined();
		expect(replaced('a$', 'icu')).toBeUndefined();
		expect(replaced('${none}', 'icu')).toBeUndefined();
	});

	test('it splits as JavaScript does', () => {
		for (const [from, of] of [
			[',', 'a,b,,c,'],
			['(-)|,', 'a-b,c'],
			['', 'abc'],
			['x*', 'axxbc'],
		])
			expect(splitByMatches(of, matchesOf(from, of))).toStrictEqual(
				of
					.split(new RegExp(from, 'u'))
					.map((piece) => (piece as string | undefined) ?? ''),
			);
	});
});

describe(copyRegex, () => {
	const work = { flags: 'gi', pattern: String.raw`a/[/"]\d` };

	test('as JavaScript it is the same expression', () => {
		expect(copyRegex(work, 'literal')).toBe(String.raw`/a\/[/"]\d/gi`);
		expect(copyRegex(work, 'string')).toBe(String.raw`"a/[/\"]\\d"`);
		expect(copyRegex({ flags: '', pattern: 'a\nb' }, 'literal')).toBe(
			String.raw`/a\nb/`,
		);
		expect(copyRegex({ flags: 'g', pattern: '' }, 'literal')).toBe(
			'/(?:)/g',
		);
	});

	test('as ObjectScript the quotes are twice, and the options inside', () => {
		expect(copyRegex(work, 'match')).toBe(
			String.raw`$MATCH(text, "(?i)a/[/""]\d")`,
		);
		expect(copyRegex({ flags: 'g', pattern: 'a\n\tb' }, 'locate')).toBe(
			'$LOCATE(text, "a"_$CHAR(10,9)_"b", 1, end, value)',
		);
		expect(copyRegex(work, 'matcher')).toContain(
			String.raw`##class(%Regex.Matcher).%New("(?i)a/[/""]\d", text)`,
		);
	});
});

describe(readRegex, () => {
	test('trusts nothing of what was kept', () => {
		expect(readRegex('x')).toBeUndefined();
		expect(
			readRegex({
				cases: [{ text: 'a' }, 4],
				engine: 'perl',
				flags: 'gzx',
			}),
		).toMatchObject({
			...NEW_REGEX,
			cases: [{ isMatch: true, text: 'a' }],
			flags: 'g',
		});
	});

	test('an engine has its own options', () => {
		expect(flagsFor('ugx', 'icu')).toBe('gx');
		expect(flagsFor('ugx', 'javascript')).toBe('gu');
	});
});
