import { describe, expect, test } from 'vitest';
import {
	fieldOf,
	findSeparator,
	irregularLines,
	lineCount,
	readSource,
	valuesOf,
} from './csv.source.ts';

const all = (text: string, separator?: string) => {
	const source = readSource(text, separator);

	return Array.from({ length: lineCount(source) }, (_, line) =>
		valuesOf(source, line),
	);
};

describe(readSource, () => {
	test('reads quotes, breaks inside them and empty fields', () => {
		expect(
			all('a,b,c\r\n"x, ""y""","two\r\nlines",\r\n\r\n,,\r\nlast,1,2'),
		).toStrictEqual([
			['a', 'b', 'c'],
			['x, "y"', 'two\r\nlines', ''],
			['', '', ''],
			['last', '1', '2'],
		]);
	});

	test('a separator at the very end has a field after it', () => {
		expect(all('a,b\n1,')).toStrictEqual([
			['a', 'b'],
			['1', ''],
		]);
	});

	test('an empty field in quotes is a row, and a blank line is not', () => {
		expect(all('a\n""\n\nb\n')).toStrictEqual([['a'], [''], ['b']]);
	});

	test('a quote in the middle of a field is a letter', () => {
		expect(all('size,name\n5",tv')).toStrictEqual([
			['size', 'name'],
			['5"', 'tv'],
		]);
		expect(all('"a"b,c')).toStrictEqual([['ab', 'c']]);
	});

	test('one that is never closed is told', () => {
		const source = readSource('a,b\n1,"two\n3,4');

		expect(source.unclosed).toBe(1);
		expect(valuesOf(source, 1)).toStrictEqual(['1', 'two\n3,4']);
		expect(readSource('a,b\n1,2').unclosed).toBe(-1);
	});

	test('each field is where it was written', () => {
		const text = 'sep=;\r\nname;note\r\n"a";b c\r\n';
		const { ends, lineEnd, separator, starts } = readSource(text);

		expect(
			[...starts].map((start, field) => text.slice(start, ends[field])),
		).toStrictEqual(['name', 'note', '"a"', 'b c']);
		expect({ lineEnd, separator }).toStrictEqual({
			lineEnd: '\r\n',
			separator: ';',
		});
	});

	test('nothing holds nothing', () => {
		expect(lineCount(readSource(''))).toBe(0);
		expect(lineCount(readSource('\n\n'))).toBe(0);
	});
});

describe(findSeparator, () => {
	test.each([
		[';', 'name;age\nPérez, Ana;30\nSoto, Luis;31'],
		// the titles alone would say a comma
		[';', 'last, first;age\nPérez;30\nSoto;31\nDíaz;32\nRuiz;33\nVera;3'],
		[';', '1,5;2,3\n4,5;6,7'],
		[',', 'a,b\n1,2'],
		[',', '1,2\n3,4'],
		['\t', 'a\tb\n1,5\t2'],
		['|', 'a|b|c\n1|2|3'],
		['|', 'a;b|c;d|e\n1|2;2|3'],
		[',', 'alone\nand\nalone'],
		['#', 'sep=#\na#b'],
	])('finds %j', (separator, text) => {
		expect(findSeparator(text)).toBe(separator);
	});
});

describe(irregularLines, () => {
	test('are the ones with other fields than the titles', () => {
		expect(
			irregularLines(readSource('a,b\n1,2\n1\n\n1,2,3')),
		).toStrictEqual({
			lines: [2, 3],
			width: 2,
		});
	});
});

describe(fieldOf, () => {
	test('has quotes when it needs them, or had them', () => {
		expect(fieldOf('a b', ',')).toBe('a b');
		expect(fieldOf('a,b', ',')).toBe('"a,b"');
		expect(fieldOf('a,b', ';')).toBe('a,b');
		expect(fieldOf('say "hi"\n', ',')).toBe('"say ""hi""\n"');
		expect(fieldOf('a', ',', true)).toBe('"a"');
	});
});
