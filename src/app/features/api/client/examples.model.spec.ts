import { describe, expect, test } from 'vitest';
import { exampleAt, exampleName } from './examples.model.ts';

describe('examples of a request', () => {
	test.each([
		['./a.json', 'C:/api/docs/a.json'],
		['answers/a b.json', 'C:/api/docs/answers/a b.json'],
		['..\\a.json', 'C:/api/a.json'],
		['D:/x/a.json', 'D:/x/a.json'],
	])('%s is at %s', (path, whole) => {
		expect(exampleAt('C:/api/docs/users.http', path)).toBe(whole);
	});

	test('each has its own name', () => {
		const example = { extension: 'json', name: 'List users', status: 200 };

		expect(exampleName({ ...example, taken: [] })).toBe(
			'list-users.200.json',
		);
		expect(
			exampleName({
				...example,
				taken: ['./list-users.200.json', 'List-Users.200-2.json'],
			}),
		).toBe('list-users.200-3.json');
	});
});
