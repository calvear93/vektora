import { describe, expect, test } from 'vitest';
import { type RegexEngine } from './regex.model.ts';
import { parseRegex } from './regex.parse.ts';
import { slowParts } from './regex.slow.ts';

const faults = (
	pattern: string,
	engine: RegexEngine = 'javascript',
	flags = '',
) =>
	parseRegex(pattern, engine, flags).errors.map(
		({ code, from, to }) => `${code} ${pattern.slice(from, to)}@${from}`,
	);

/** Whether the engine of JavaScript takes an expression. */
const isTaken = (pattern: string, flags: string) => {
	try {
		return Boolean(new RegExp(pattern, flags));
	} catch {
		return false;
	}
};

describe('what is wrong in an expression', () => {
	test.each([
		['a(b', 'openGroup (@1'],
		['a)b', 'closeGroup )@1'],
		['[a-', 'openClass [@0'],
		['*a', 'nothingToRepeat *@0'],
		['a**', 'nothingToRepeat *@2'],
		['^*', 'nothingToRepeat *@1'],
		['a{3,1}', 'badRepeat {3,1}@1'],
		['[z-a]', 'badRange z-a@1'],
		['a\\', 'endEscape \\@1'],
		['(?<n>a)(?<n>b)', 'sameName n@10'],
		['(?<1>a)', 'badName 1>@3'],
		['a++', 'notHere +@2'],
		['(?>a)', 'notHere (?>@0'],
		['(?i)a', 'notHere (?i)@0'],
	])('%s', (pattern, fault) => {
		expect(faults(pattern)).toStrictEqual([fault]);
		expect(isTaken(pattern, '')).toBe(false);
	});

	test('the option u is stricter, as the engine is', () => {
		for (const pattern of [
			String.raw`\-`,
			String.raw`\y`,
			'a{',
			'}',
			String.raw`(a)\2`,
		]) {
			expect(faults(pattern, 'javascript', 'u').length).toBe(1);
			expect(isTaken(pattern, 'u')).toBe(false);
		}

		expect(faults(String.raw`\-\y{`)).toStrictEqual([]);
	});

	test('what is right has nothing wrong, in either engine', () => {
		const both = [
			String.raw`^(?<year>\d{4})-(?:0[1-9]|1[0-2])\b.*?$`,
			String.raw`[\w\-.]+@[^\s@]{2,}(?=x)(?<!y)`,
			String.raw`(a)|\1|\u00e1|[\]\\]`,
			'',
			'a||b',
			'[^]a-]'.replace('^]', '^'),
		];

		for (const pattern of both) {
			expect(faults(pattern)).toStrictEqual([]);
			expect(isTaken(pattern, '')).toBe(true);
			expect(faults(pattern, 'icu')).toStrictEqual([]);
		}

		for (const pattern of [
			'a++(?>b)(?i)c(?#says)',
			String.raw`\Aa\h\Q(*\E\Z`,
			'[[:alpha:]&&[^a]]',
			'[]a]',
		])
			expect(faults(pattern, 'icu')).toStrictEqual([]);
	});

	test('with the option x the spaces and the comments are not of it', () => {
		const { errors, root } = parseRegex('a # ( one\n b', 'icu', 'x');

		expect(errors).toStrictEqual([]);
		expect(root).toMatchObject({
			items: [{ char: 'a' }, { type: 'comment' }, { char: 'b' }],
		});
	});
});

describe('the parts of an expression', () => {
	test('say what they are and where', () => {
		const { groups, names, root } = parseRegex(
			String.raw`(?<n>[^a-c\d]{2,}?)|\k<n>`,
			'javascript',
		);

		expect(groups).toBe(1);
		expect([...names]).toStrictEqual([[1, 'n']]);
		expect(root).toMatchObject({
			options: [
				{
					child: {
						child: {
							isNegated: true,
							items: [
								{ first: 'a', last: 'c', type: 'range' },
								{ kind: 'digit', type: 'shorthand' },
							],
							type: 'class',
						},
						max: Infinity,
						min: 2,
						mode: 'lazy',
						sign: { from: 13, to: 18 },
						type: 'quantifier',
					},
					index: 1,
					kind: 'capture',
					name: 'n',
				},
				{ target: 'n', type: 'reference' },
			],
			type: 'alternation',
		});
	});
});

describe('an expression that can be slow', () => {
	const slow = (pattern: string, engine: RegexEngine = 'javascript') =>
		slowParts(parseRegex(pattern, engine).root).map(({ kind }) => kind);

	test.each([
		'(a+)+',
		'(a*)*b',
		String.raw`^(\w+\s?)+$`,
		'(aa+)+',
		String.raw`(\w|\d)+$`,
		'((a+)b?)*',
		'(?:x|(?:y+))+$',
	])('%s doubles with each letter', (pattern) => {
		expect(slow(pattern)).toStrictEqual(['nested']);
	});

	test.each([String.raw`\d+\d+$`, '.*.*x', String.raw`\s*,?\s*$`])(
		'%s takes the same twice',
		(pattern) => {
			expect(slow(pattern)).toStrictEqual(['twice']);
		},
	);

	test.each([
		String.raw`(\d+,)+`,
		'(xa+)+',
		'(a|b)+',
		String.raw`\d+-\d+`,
		String.raw`^[\w.]+@[\w.]+$`,
		'(ab|cd)*',
	])('%s does not', (pattern) => {
		expect(slow(pattern)).toStrictEqual([]);
	});

	test('one that gives nothing back does not', () => {
		expect(slow('(a++)+', 'icu')).toStrictEqual([]);
		expect(slow('(?>a+)+', 'icu')).toStrictEqual([]);
	});
});
