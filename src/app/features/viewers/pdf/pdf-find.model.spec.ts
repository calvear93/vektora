import { describe, expect, test } from 'vitest';
import { findIn, foldText, piecesOf, readPage } from './pdf-find.model.ts';

const pieces = [
	{ hasEOL: false, str: 'Atención de ' },
	{ hasEOL: true, str: 'urgencia' },
	{ hasEOL: false, str: 'Médica y urgente 🚑' },
];

describe('foldText', () => {
	test('leaves out accents and capitals, and is as long as it was', () => {
		expect(foldText('ÁRBOL Ñandú')).toBe('arbol nandu');
		expect(foldText('İstanbul ß 🚑')).toHaveLength('İstanbul ß 🚑'.length);
	});
});

describe('findIn', () => {
	const page = readPage(pieces);

	test('finds a text however it is written, one place after the other', () => {
		expect(
			findIn(3, page, 'URGEN').map(({ from, page: at }) => [at, from]),
		).toStrictEqual([
			[3, 12],
			[3, 30],
		]);
	});

	test('goes over the end of a line and over several pieces', () => {
		const [match] = findIn(0, page, 'de  urgencia medica');

		expect(match).toMatchObject({ from: 9, to: 27 });
		expect(
			piecesOf(
				page,
				match,
				pieces.map(({ str }) => str.length),
			),
		).toStrictEqual([
			{ from: 9, index: 0, to: 12 },
			{ from: 0, index: 1, to: 8 },
			{ from: 0, index: 2, to: 6 },
		]);
	});

	test('finds nothing for nothing', () => {
		expect(findIn(0, page, '  ')).toStrictEqual([]);
	});
});
