import { describe, expect, test } from 'vitest';
import {
	addressOf,
	isLocalUrl,
	keysOverPages,
	linkPlaceOf,
	opensHere,
} from './browser.model.ts';

describe('what is written as an address', () => {
	test.each([
		['localhost:3000', 'http://localhost:3000/'],
		['127.0.0.1:8080/a?b=1', 'http://127.0.0.1:8080/a?b=1'],
		['[::1]:5173', 'http://[::1]:5173/'],
		['10.20.0.4', 'http://10.20.0.4/'],
		['example.com', 'https://example.com/'],
		[' www.example.cl/ruta ', 'https://www.example.cl/ruta'],
		['http://example.com', 'http://example.com/'],
		['HTTPS://Example.com/A', 'https://example.com/A'],
	])('%s is %s', (written, url) => {
		expect(addressOf(written)).toBe(url);
	});

	test.each([
		'',
		'two words',
		'word',
		'file:///C:/a.txt',
		'javascript:alert(1)',
		'ftp://example.com',
		'data:text/html,a',
	])('"%s" is none', (written) => {
		expect(addressOf(written)).toBeUndefined();
	});
});

describe('where a link opens', () => {
	const local = 'http://localhost:5173/a';
	const web = 'https://example.com/';

	test('is what the settings say', () => {
		const where = (url: string, place: 'inside' | 'local' | 'outside') =>
			opensHere(url, { isAvailable: true, place });

		expect(where(web, 'outside')).toBe(false);
		expect(where(local, 'outside')).toBe(false);
		expect(where(web, 'inside')).toBe(true);
		expect(where(web, 'local')).toBe(false);
		expect(where(local, 'local')).toBe(true);
	});

	test('is the other one when it is asked for', () => {
		const other = (url: string, place: 'inside' | 'local' | 'outside') =>
			opensHere(url, { isAvailable: true, isOther: true, place });

		expect(other(web, 'outside')).toBe(true);
		expect(other(web, 'inside')).toBe(false);
		expect(other(local, 'local')).toBe(false);
	});

	test('a mail, and all of them where there is no view, go out', () => {
		for (const isOther of [false, true]) {
			expect(
				opensHere('mailto:a@example.com', {
					isAvailable: true,
					isOther,
					place: 'inside',
				}),
			).toBe(false);
			expect(
				opensHere(web, {
					isAvailable: false,
					isOther,
					place: 'inside',
				}),
			).toBe(false);
		}
	});

	test('a setting that is not known is the browser of the person', () => {
		expect(linkPlaceOf(undefined)).toBe('outside');
		expect(linkPlaceOf('somewhere')).toBe('outside');
	});

	test('a site that only looks as one of this computer is not', () => {
		expect(isLocalUrl('http://localhost.example.com')).toBe(false);
		expect(isLocalUrl('http://127.0.0.1.example.com')).toBe(false);
		expect(isLocalUrl('http://localhost@example.com')).toBe(false);
		expect(isLocalUrl('http://app.localhost:3000')).toBe(true);
	});
});

describe('the keys of the app over a page', () => {
	const has = (keys: ReturnType<typeof keysOverPages>, key: string) =>
		keys.filter((one) => one.key === key);

	test('are told by the number the system gives them', () => {
		expect(
			has(keysOverPages({ newTab: 'Mod+Shift+T' }), 't'),
		).toContainEqual({
			alt: false,
			code: 84,
			ctrl: true,
			key: 't',
			shift: true,
		});
		expect(has(keysOverPages({ toggleGit: 'F8' }), 'f8')).toStrictEqual([
			{ alt: false, code: 119, ctrl: false, key: 'f8', shift: false },
		]);
	});

	test('leave to the page the one that loads it again', () => {
		expect(has(keysOverPages({ openRecent: 'mod+r' }), 'r')).toStrictEqual(
			[],
		);
		expect(
			has(keysOverPages({ openRecent: 'mod+alt+r' }), 'r'),
		).toHaveLength(1);
	});

	test('leave to the page what it writes and copies with', () => {
		const keys = keysOverPages({ toggleGit: 'g' });

		expect(has(keys, 'g')).toStrictEqual([]);
		for (const key of ['a', 'c', 'v', 'z'])
			expect(
				has(keys, key).filter(({ alt, shift }) => !alt && !shift),
			).toStrictEqual([]);
	});
});
