import { describe, expect, test } from 'vitest';
import { byDomain, cookieProblems, newCookie } from './jar.model.ts';

describe('the cookies of a jar', () => {
	test('they are told by their host', () => {
		const cookies = [
			{ ...newCookie('b.example.com'), name: 'x' },
			{ ...newCookie('a.example.com'), name: 'y' },
			{ ...newCookie('b.example.com'), name: 'z' },
		];

		expect(
			byDomain(cookies).map(
				({ cookies: own, domain }) =>
					`${domain}: ${own.map(({ name }) => name).join(' ')}`,
			),
		).toStrictEqual(['a.example.com: y', 'b.example.com: x z']);
	});

	test('one that cannot be says why', () => {
		const good = { ...newCookie('a.example.com'), name: 'id' };

		expect(cookieProblems(good)).toStrictEqual([]);
		expect(cookieProblems(newCookie())).toStrictEqual(['domain', 'name']);
		expect(
			cookieProblems({
				...good,
				domain: 'https://a.example.com/',
				name: 'a=b',
				path: 'x',
				value: 'a; Domain=other',
			}),
		).toStrictEqual(['domain', 'name', 'path', 'value']);
	});
});
