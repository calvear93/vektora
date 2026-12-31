import { describe, expect, test } from 'vitest';
import { ALL_TEXT_ACTIONS } from '../../shortcuts/text-actions.ts';
import { CHANGES, isOfLines, LINES, wordsOf } from './text-case.model.ts';

test('every action does something to a text, or to its lines', () => {
	expect(
		ALL_TEXT_ACTIONS.filter((action) => !isOfLines(action)).toSorted(),
	).toStrictEqual(Object.keys(CHANGES).toSorted());
});

test.each([
	['parseHTMLText', ['parse', 'HTML', 'Text']],
	['parse-html_text.now', ['parse', 'html', 'text', 'now']],
	['año nuevo', ['año', 'nuevo']],
	['utf8Text v2', ['utf8', 'Text', 'v2']],
	["don't stop", ['dont', 'stop']],
	['—', []],
])('the words of %s', (text, words) => {
	expect(wordsOf(text)).toStrictEqual(words);
});

test.each([
	['textUpper', 'año straße', 'AÑO STRASSE'],
	['textLower', 'AÑO', 'año'],
	['textTitle', "el AÑO d'une fête", "El Año D'une Fête"],
	[
		'textSentence',
		'HOLA. ¿QUÉ TAL? v1.2 SALE\nOTRA',
		'Hola. ¿Qué tal? V1.2 sale\nOtra',
	],
	['textCamel', 'Fecha de Nacimiento', 'fechaDeNacimiento'],
	['textPascal', 'fecha_de_nacimiento', 'FechaDeNacimiento'],
	['textSnake', 'fechaDeNacimiento', 'fecha_de_nacimiento'],
	['textConstant', 'parseHTMLText', 'PARSE_HTML_TEXT'],
	['textKebab', 'Fecha de Nacimiento', 'fecha-de-nacimiento'],
	['textDot', 'fechaDe', 'fecha.de'],
	['textSwap', 'Hola Ñandú', 'hOLA ñANDÚ'],
	['textCamel', '\tuna línea\n\n\tOtra línea ', '\tunaLínea\n\n\totraLínea '],
	[
		'textNormalize',
		'«Ñandú» d’Ávila, pingüino ´ø´ straße Łódź çå',
		'Nandu dAvila, pinguino o strasse Lodz ca',
	],
	['textAccents', 'Ñandú año', 'Nandu ano'],
	// the same letters, each written with its mark apart
	['textAccents', 'n\u0303u\u0301', 'nu'],
	['textAccents', 'が й 한 👩‍⚕️', 'が й 한 👩‍⚕️'],
	['textAccentsButEnye', 'Ñandú año', 'Ñandu año'],
	['textQuotes', `l'été "x" ‘y’ \`z\``, 'lété x y z'],
	['textSymbols', '¡Hola, (mundo)! #1 👍🏽', 'Hola mundo 1 '],
	['textPlain', '“a” – ‘b’…\u00A0c', `"a" - 'b'... c`],
	['textSlug', '¿Cómo está el Ñandú?', 'como-esta-el-nandu'],
	['textTrim', '  a b  \n\tc ', 'a b\nc'],
	['textCollapse', 'a  \t b\n  c', 'a b\n c'],
	['textInvisible', 'a\u200Bb\uFEFFc\u202E d\u200D', 'abc d'],
	['textInvisible', '👩‍⚕️ می‌خواهم\tx', '👩‍⚕️ می‌خواهم\tx'],
	['textToHtml', `<a b="c">&'`, '&lt;a b=&quot;c&quot;&gt;&amp;&#39;'],
	['textFromHtml', '&lt;b&gt; &eacute;&#241;&#x41; &nada;', '<b> éñA &nada;'],
	['textFromJson', '"a\\nb"', 'a\nb'],
] as const)('%s of %j', (action, before, after) => {
	expect(CHANGES[action](before)).toBe(after);
});

test.each([
	['textToBase64', 'textFromBase64'],
	['textToUrl', 'textFromUrl'],
	['textToHtml', 'textFromHtml'],
	['textToJson', 'textFromJson'],
] as const)('%s is undone by %s', (there, back) => {
	const text = 'Ñandú «a&b» "c" \\ 100% 👍\n\tfin';

	expect(CHANGES[back](CHANGES[there](text)!)).toBe(text);
});

describe('a text that is not what is undone', () => {
	test.each([
		['textFromBase64', 'no es!'],
		// the bytes of an image
		['textFromBase64', '/9j/4AAQ'],
		['textFromUrl', '100%'],
		['textFromJson', 'a "b" c'],
		['textFromJson', String.raw`\x`],
	] as const)('%s leaves %j alone', (action, text) => {
		expect(CHANGES[action](text)).toBeUndefined();
	});
});

test('the lines', () => {
	const lines = ['b10', 'b2', '', 'a', 'b2'];

	expect(LINES.textSort(lines)).toStrictEqual(['', 'a', 'b2', 'b2', 'b10']);
	expect(LINES.textSortDown(lines)[0]).toBe('b10');
	expect(LINES.textUnique(lines)).toStrictEqual(['b10', 'b2', '', 'a']);
	expect(LINES.textNoEmpty(lines)).toHaveLength(4);
	expect(LINES.textJoin(['\ta ', '', '  b'])).toStrictEqual(['\ta b']);
	expect(LINES.textNumber(['a', 'b'])).toStrictEqual(['1. a', '2. b']);
});
