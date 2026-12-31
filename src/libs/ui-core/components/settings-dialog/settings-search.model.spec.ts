import { expect, test } from 'vitest';
import { searchSettings } from './settings-search.model.ts';

const ENTRIES = [
	{ keywords: ['oscuro'], label: 'Tema', section: 'look' },
	{ label: 'Tamaño del texto', section: 'look' },
	{ label: 'Mostrar el tamaño', section: 'files' },
];
const name = (id: string) =>
	({ files: 'Archivos', look: 'Apariencia' })[id] ?? '';
const find = (query: string) =>
	searchSettings(ENTRIES, query, name).map(({ label }) => label);

test('an option is found by its name, with no accents, or by other words', () => {
	expect(find('tamano')).toStrictEqual([
		'Tamaño del texto',
		'Mostrar el tamaño',
	]);
	expect(find('OSCURO')).toStrictEqual(['Tema']);
});

test('every word counts, and the name of the category is one of them', () => {
	expect(find('tamaño archivos')).toStrictEqual(['Mostrar el tamaño']);
	expect(find('tamaño nada')).toStrictEqual([]);
	expect(find('  ')).toStrictEqual([]);
});
