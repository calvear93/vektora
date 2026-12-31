import { describe, expect, test } from 'vitest';
import { spellingPlaceOf, wordsIn } from './spelling.model.ts';

const words = (text: string) => wordsIn(text).map(({ word }) => word);

describe(wordsIn, () => {
	test('gives the words where they are, as a dictionary has them', () => {
		expect(wordsIn('«Atención», don’t.', 10)).toStrictEqual([
			{ from: 11, to: 19, word: 'Atención' },
			{ from: 22, to: 27, word: "don't" },
		]);
		// an accent that is a letter of its own is the same word
		expect(words('camio\u0301n')).toStrictEqual(['camión']);
	});

	test.each([
		['https://example.com/recivir?x=paziente ver', ['ver']],
		['escribe a juan.perezz@example.com hoy', ['escribe', 'hoy']],
		['mira ./src/apli/recivir.ts y C:\\Carpetta\\algo', ['mira']],
		['abre config.jsson ahora', ['abre', 'ahora']],
		['la versión v1.2.3b y el hash 3fa9c0de', ['versión', 'hash']],
		['usa `recivir()` siempre', ['usa', 'siempre']],
		['HL7, FHIR, URLs y HTML', []],
		['--no-chekc es una opción', ['una', 'opción']],
		['@param {string} nmae - el nombre', ['nombre']],
		[String.raw`uno\ndos`, ['uno', 'dos']],
		['lo pide @cristofer con #etiketa', ['pide', 'con']],
		['paciente/médico', ['paciente', 'médico']],
	])('%s', (text, expected) => {
		expect(words(text)).toStrictEqual(expected);
	});

	test('a name is checked by its words', () => {
		expect(wordsIn('readHTMLFile user_adress')).toStrictEqual([
			{ from: 0, to: 4, word: 'read' },
			{ from: 8, to: 12, word: 'File' },
			{ from: 13, to: 17, word: 'user' },
			{ from: 18, to: 24, word: 'adress' },
		]);
	});
});

describe(spellingPlaceOf, () => {
	test.each([
		['README.md', 'markdown', 'prose'],
		['notas.txt', undefined, 'prose'],
		['a.ts', 'typescript', 'code'],
		['a.csv', 'csv', undefined],
		['a.bin', undefined, undefined],
	])('%s', (path, language, place) => {
		expect(spellingPlaceOf(path, language)).toBe(place);
	});
});
