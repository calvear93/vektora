import { describe, expect, test } from 'vitest';
import routine from '../languages/fixtures/ClinicLog.mac?raw';
import visit from '../languages/fixtures/Visit.cls?raw';
import { FormatError } from './format.error.ts';
import { formatObjectScript } from './objectscript.format.ts';

const plain = (text: string) => text.replaceAll('\r\n', '\n');

const method = (...lines: string[]) =>
	['Class A.B', '{', '', 'Method Go()', '{', ...lines, '}', '', '}', ''].join(
		'\n',
	);

const failure = (text: string) => {
	try {
		formatObjectScript(text);
	} catch (error) {
		return error;
	}

	return undefined;
};

describe('formatting ObjectScript', () => {
	test.each([
		['a class', visit],
		['a routine', routine],
	])('%s that is right stays as it is', (_, text) => {
		expect(formatObjectScript(plain(text))).toBe(plain(text));
	});

	test('its braces say how deep each line is', () => {
		const text = method(
			'\tif x {',
			'\tset y=1   ',
			'\t\t\t\tfor i=1:1:3 {',
			'\t\tw i',
			'\t }',
			'\t\t} else {',
			'\t s z=1 }',
			'\tq',
		);
		const once = formatObjectScript(text);

		expect(once).toBe(
			method(
				'\tif x {',
				'\t\tset y=1',
				'\t\tfor i=1:1:3 {',
				'\t\t\tw i',
				'\t\t}',
				'\t} else {',
				'\t\ts z=1 }',
				'\tq',
			),
		);
		expect(formatObjectScript(once)).toBe(once);
	});

	test('it keeps the step the file has', () => {
		expect(
			formatObjectScript(method('    if x {', '    set y=1', '    }')),
		).toBe(method('    if x {', '        set y=1', '    }'));
	});

	test('one empty line is left of several, and one end of line', () => {
		expect(
			formatObjectScript(`${method('\ts x=1', '', '  ', '', '\tq')}\n\n`),
		).toBe(method('\ts x=1', '', '\tq'));
	});

	test('a label, the points of a block and a directive are where they were', () => {
		const text = [
			'log ; a routine',
			'#if x',
			'  #define Y 1',
			'\tf  s x=1 d',
			'\t. i x d',
			'\t. . s y=1',
			'last(line)',
			'\tq',
			'',
		].join('\n');

		expect(formatObjectScript(text)).toBe(text);
	});

	test('what is not code is not touched', () => {
		const text = [
			'Class A.B',
			'{',
			'',
			'ClassMethod Go() [ Language = python ]',
			'{',
			'  if x:   ',
			'      go()',
			'',
			'',
			'  end()',
			'}',
			'',
			'XData Page',
			'{',
			'<a>  ',
			'',
			'',
			'     <b/></a>',
			'}',
			'',
			'}',
			'',
		].join('\n');

		expect(formatObjectScript(text)).toBe(text);
	});

	test('a comment and a statement of several lines move as one', () => {
		expect(
			formatObjectScript(
				method(
					'\tif x {',
					'\t/* one  ',
					'\t   two } */',
					'\t&sql(SELECT a',
					'\t       FROM b)',
					'\t}',
				),
			),
		).toBe(
			method(
				'\tif x {',
				'\t\t/* one  '.trimEnd(),
				'\t\t   two } */',
				'\t\t&sql(SELECT a',
				'\t\t       FROM b)',
				'\t}',
			),
		);
	});

	test('what is written for the browser moves with the line that opens it', () => {
		expect(
			formatObjectScript(
				method(
					'\tif x {',
					'\t&html<<p>',
					'\t     one',
					'\t</p>>',
					'\t}',
				),
			),
		).toBe(
			method(
				'\tif x {',
				'\t\t&html<<p>',
				'\t\t     one',
				'\t\t</p>>',
				'\t}',
			),
		);
	});

	test('a brace that is missing or left over says its line, and changes nothing', () => {
		expect(failure(method('\tif x {', '\tset y=1'))).toMatchObject({
			fault: 'unclosed',
		});
		expect(failure('a ;\n\tset x=1\n\t}\n')).toMatchObject({
			fault: 'unopened',
			line: 3,
		});
		expect(failure('a ;\n\tif x {\n\tset y=1\n')).toBeInstanceOf(
			FormatError,
		);
	});
});
