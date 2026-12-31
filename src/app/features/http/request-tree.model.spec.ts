import { describe, expect, test } from 'vitest';
import { requestRows } from './request-tree.model.ts';

const file = (name: string, ...requests: string[]) => ({
	name,
	path: `/p/${name}`,
	requests: requests.map((title, line) => ({
		line,
		method: 'GET',
		name: title,
		url: `https://a.dev/${line}`,
	})),
});
const FILES = [
	file('b.http', 'loose'),
	file('api/users.http', 'List', 'Creación'),
	file('api/deep/x.http', 'deep one'),
];
const names = (...given: Parameters<typeof requestRows>) =>
	requestRows(...given).map((row) =>
		row.kind === 'request' ? row.request.name : row.name,
	);

describe('tree of requests', () => {
	test('folders go first, each with its files and their requests', () => {
		expect(names(FILES, new Set())).toStrictEqual([
			'api',
			'deep',
			'x.http',
			'deep one',
			'users.http',
			'List',
			'Creación',
			'b.http',
			'loose',
		]);
	});

	test('what is folded has nothing under it', () => {
		expect(names(FILES, new Set(['api/', '/p/b.http']))).toStrictEqual([
			'api',
			'b.http',
		]);
		expect(names(FILES, new Set(['api/deep/']))).toContain('users.http');
		expect(names(FILES, new Set(['api/deep/']))).not.toContain('x.http');
	});

	test('a search opens what it finds, whatever its accents', () => {
		expect(names(FILES, new Set(['api/']), 'creacion')).toStrictEqual([
			'api',
			'users.http',
			'Creación',
		]);
		expect(names(FILES, new Set(), 'users get')).toHaveLength(4);
		expect(names(FILES, new Set(), 'nothing')).toStrictEqual([]);
	});
});
