import { existsSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { fileIconOf, folderIconOf } from './file-icon.model.ts';
import { EXTENSIONS, FOLDERS, NAMES } from './file-icon.table.ts';

describe('file icon model', () => {
	// tests
	test.each([
		['src/main.rs', 'rust'],
		['C:\\data\\Users.CSV', 'csv'],
		['App.tsx', 'react-ts'],
		['package.json', 'node'],
		['tsconfig.json', 'tsconfig'],
		['.env.local', 'lock'],
		['Dockerfile', 'docker'],
		['Dockerfile.dev', 'docker'],
		['tabs.model.spec.ts', 'ts-test'],
		['types.d.ts', 'dts'],
		['Clinical.Patient.cls', 'objectscript'],
		['order.bpmn', 'diagram'],
		['CLAUDE.md', 'claude'],
	])('%s', (path, icon) => {
		expect(fileIconOf(path)).toBe(icon);
	});

	test('what is not known is a plain sheet', () => {
		expect(fileIconOf('notes.xyz')).toBe('document');
		// not the member every object has
		expect(fileIconOf('constructor')).toBe('document');
		expect(fileIconOf('a.constructor')).toBe('document');
	});

	test('a folder is drawn by its name, and a plain one tells when it is open', () => {
		expect(folderIconOf('/repo/SRC/')).toBe('folder-orange-code');
		expect(folderIconOf('/repo/billing')).toBe('folder');
		expect(folderIconOf('/repo/billing', true)).toBe('folder-open');
	});

	test('every icon has its drawing', () => {
		const all = [EXTENSIONS, NAMES, FOLDERS].flatMap(Object.keys);

		expect(
			all.filter((icon) => !existsSync(`public/file-icons/${icon}.svg`)),
		).toStrictEqual([]);
	});
});
