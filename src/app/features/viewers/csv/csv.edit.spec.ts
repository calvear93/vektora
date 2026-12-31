import { describe, expect, test } from 'vitest';
import {
	applyChanges,
	changeSeparator,
	duplicateLines,
	insertColumn,
	insertLines,
	invertChanges,
	moveColumn,
	moveLines,
	removeColumns,
	removeLines,
	setValues,
	type TextChange,
} from './csv.edit.ts';
import { type CsvSource, readSource } from './csv.source.ts';

/** With all a file may have that a program that writes it whole would change. */
const TEXT =
	'name;note;n\r\n"Ana";"say ""hi""";1\r\n\r\nLuis; spaced ;02\nEva;;\r\n"a";b';

/** The text after a change, which has to be one that can be taken back. */
const after = (
	text: string,
	change: (source: CsvSource) => TextChange[],
	separator?: string,
) => {
	const changes = change(readSource(text, separator));
	const next = applyChanges(text, changes);

	expect(applyChanges(next, invertChanges(text, changes))).toBe(text);

	return next;
};

describe(setValues, () => {
	const set = (line: number, column: number, value: string, text = TEXT) =>
		after(text, (source) => setValues(source, [{ column, line, value }]));

	test('writes over one cell, and the rest is the same letter by letter', () => {
		expect(set(2, 2, '03')).toBe(TEXT.replace('02', '03'));
		expect(set(2, 1, 'x')).toBe(TEXT.replace(' spaced ', 'x'));
	});

	test('one that had quotes keeps them, and one that needs them gets them', () => {
		expect(set(1, 0, 'Eli')).toBe(TEXT.replace('"Ana"', '"Eli"'));
		expect(set(3, 1, 'a;b')).toBe(TEXT.replace('Eva;;', 'Eva;"a;b";'));
		expect(set(2, 0, 'L\nu')).toBe(TEXT.replace('Luis', '"L\nu"'));
	});

	test('what it says already changes nothing', () => {
		expect(
			setValues(readSource(TEXT), [
				{ column: 1, line: 1, value: 'say "hi"' },
				{ column: 9, line: 1, value: '' },
			]),
		).toStrictEqual([]);
	});

	test('a short line gets the fields it lacks', () => {
		expect(set(4, 3, 'x', TEXT)).toBe(`${TEXT};;x`);
	});

	test('several at once, in any order', () => {
		expect(
			after(TEXT, (source) =>
				setValues(source, [
					{ column: 2, line: 3, value: '9' },
					{ column: 0, line: 0, value: 'who' },
					{ column: 0, line: 3, value: 'Eve' },
				]),
			),
		).toBe(TEXT.replace('name', 'who').replace('Eva;;', 'Eve;;9'));
	});

	test('in a file of one column, an empty one does not make a blank line', () => {
		expect(set(1, 0, '', 'a\nb\nc')).toBe('a\n""\nc');
	});
});

describe(insertLines, () => {
	test('go before a line, or after the last one, ended as the file ends', () => {
		expect(
			after('a,b\r\n1,2\r\n', (source) =>
				insertLines(source, 1, [['x', 'y,z']]),
			),
		).toBe('a,b\r\nx,"y,z"\r\n1,2\r\n');
		expect(
			after('a,b\n1,2\n', (source) =>
				insertLines(source, 2, [
					['', ''],
					['3', '4'],
				]),
			),
		).toBe('a,b\n1,2\n,\n3,4\n');
		expect(
			after('a,b\n1,2', (source) => insertLines(source, 2, [['3', '4']])),
		).toBe('a,b\n1,2\n3,4');
	});
});

describe(duplicateLines, () => {
	test('writes them again as they are', () => {
		expect(after(TEXT, (source) => duplicateLines(source, 1, 1))).toBe(
			TEXT.replace(
				'"Ana";"say ""hi""";1',
				'"Ana";"say ""hi""";1\r\n"Ana";"say ""hi""";1',
			),
		);
	});
});

describe(removeLines, () => {
	const drop = (lines: number[], text: string) =>
		after(text, (source) => removeLines(source, lines));

	test('takes each with its break', () => {
		expect(drop([1, 3], 'a\nb\nc\nd\n')).toBe('a\nc\n');
		expect(drop([2], TEXT)).toBe(TEXT.replace('Luis; spaced ;02\n', ''));
	});

	test('a file that ends with no break still does', () => {
		expect(drop([2, 3], 'a\nb\nc\nd')).toBe('a\nb');
		expect(drop([1, 3], 'a\r\nb\r\nc\r\nd')).toBe('a\r\nc');
		expect(drop([0], 'a')).toBe('');
	});
});

describe(moveLines, () => {
	test('changes places with the one beside them', () => {
		const text = 'a\nb\r\nc\nd';
		const move = (first: number, last: number, step: -1 | 1) =>
			after(text, (source) => moveLines(source, first, last, step));

		expect(move(1, 1, 1)).toBe('a\nc\r\nb\nd');
		expect(move(2, 3, -1)).toBe('a\nc\nd\r\nb');
		expect(move(0, 0, -1)).toBe(text);
		expect(move(3, 3, 1)).toBe(text);
	});
});

describe('columns', () => {
	test('one is written in each line that gets to it', () => {
		expect(
			after('a,b\n"1",2\n3\n', (source) =>
				insertColumn(source, 2, (line) => (line === 0 ? 'c,d' : '')),
			),
		).toBe('a,b,"c,d"\n"1",2,\n3\n');
		expect(
			after('a\n1', (source) => insertColumn(source, 0, () => '')),
		).toBe(',a\n,1');
	});

	test('are taken away, and the other fields stay as they are', () => {
		expect(after(TEXT, (source) => removeColumns(source, [0, 2]))).toBe(
			'note\r\n"say ""hi"""\r\n\r\n spaced \n""\r\nb',
		);
	});

	test('goes to another place, in a short line too', () => {
		expect(
			after('a,b,c\n"1",2,3\n4\n5,6', (source) =>
				moveColumn(source, 0, 2),
			),
		).toBe('b,c,a\n2,3,"1"\n,,4\n6,,5');
	});
});

describe(changeSeparator, () => {
	test('puts in quotes what needs them now, and says it to Excel', () => {
		expect(
			after('sep=;\na;b\n1,5;"x;""y"""\n', (source) =>
				changeSeparator(source, ','),
			),
		).toBe('sep=,\na,b\n"1,5","x;""y"""\n');
	});

	test('back and forth, the values are the same', () => {
		const there = after(TEXT, (source) => changeSeparator(source, '\t'));
		const values = (text: string) => {
			const source = readSource(text);

			return [...source.starts].map((start, field) =>
				text.slice(start, source.ends[field]),
			);
		};

		expect(values(there)).toStrictEqual(values(TEXT));
	});
});
