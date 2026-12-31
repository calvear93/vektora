import { describe, expect, test } from 'vitest';
import {
	arrive,
	isPagePath,
	NO_TRAIL,
	placeIn,
	scrolledTo,
} from './page-trail.model.ts';

const through = (...places: string[]) =>
	places.reduce(
		(trail, place) => arrive(trail, place, place, true),
		NO_TRAIL,
	);
const placesOf = ({ stops }: ReturnType<typeof through>) =>
	stops.map(({ place }) => place);

describe('placeIn, with what a page may say', () => {
	const base = 'http://pages.localhost/key/';

	test.each([
		'../secret.txt',
		'docs/../../secret.txt',
		'..%2fsecret.txt',
		'..%5csecret.txt',
		'C:/Windows/win.ini',
		'docs/a.txt%3A%3A$DATA',
		'/etc/passwd',
		'%2Fetc/passwd',
		'a%00.html',
		'%zz',
	])('%j is no place of its folder', (place) => {
		expect(placeIn(base + place, base)).toBeUndefined();
	});

	test('a name with dots is one', () => {
		expect(placeIn(`${base}docs/a..b.html`, base)?.path).toBe(
			'docs/a..b.html',
		);
	});
});

describe('arrive', () => {
	test('keeps the places a frame goes through', () => {
		const trail = through('a.html', 'a.html#/one', 'b.html');

		expect(placesOf(trail)).toStrictEqual([
			'a.html',
			'a.html#/one',
			'b.html',
		]);
		expect(trail.at).toBe(2);
	});

	test('says a place again to give it its title, and adds nothing', () => {
		const trail = arrive(through('a.html'), 'a.html', 'Reports', false);

		expect(trail.stops).toHaveLength(1);
		expect(trail.stops[0].title).toBe('Reports');
		// one told with no title keeps the one it had
		expect(arrive(trail, 'a.html', '', false).stops[0].title).toBe(
			'Reports',
		);
	});

	test('goes back when the page goes back by itself, and on again', () => {
		const back = arrive(through('a', 'b', 'c'), 'b', 'b', false);

		expect(back.at).toBe(1);
		expect(back.stops).toHaveLength(3);
		expect(arrive(back, 'c', 'c', false).at).toBe(2);
	});

	test('a link to the place before is a step on, not back', () => {
		const trail = arrive(through('a', 'b'), 'a', 'a', true);

		expect(placesOf(trail)).toStrictEqual(['a', 'b', 'a']);
		expect(trail.at).toBe(2);
	});

	test('forgets what was ahead once another way is taken', () => {
		const back = arrive(through('a', 'b', 'c'), 'b', 'b', false);

		expect(placesOf(arrive(back, 'd', 'd', true))).toStrictEqual([
			'a',
			'b',
			'd',
		]);
	});

	test('keeps the last places of a long way', () => {
		const trail = through(
			...Array.from({ length: 140 }, (_, index) => `p${index}`),
		);

		expect(trail.stops).toHaveLength(100);
		expect(trail.stops[trail.at].place).toBe('p139');
	});
});

test('scrolledTo writes down only where the place on show is', () => {
	const trail = scrolledTo(through('a', 'b'), 3, 400);

	expect(trail.stops.map(({ y }) => y)).toStrictEqual([0, 400]);
});

describe('placeIn', () => {
	const base = 'http://vektora-page.localhost/k1/';

	test('tells the file and the anchor of an address', () => {
		expect(placeIn(`${base}docs/a%20b.html#/x#y`, base)).toStrictEqual({
			anchor: '/x#y',
			path: 'docs/a b.html',
			place: 'docs/a%20b.html#/x#y',
		});
		expect(placeIn(`${base}docs/?q=1`, base)?.path).toBe('docs/');
	});

	test('is nothing for an address of another place, or one that is broken', () => {
		expect(placeIn('https://example.com/a.html', base)).toBeUndefined();
		expect(placeIn(`${base}%E0%A4%A`, base)).toBeUndefined();
	});
});

test('isPagePath tells what a frame shows from what another viewer does', () => {
	for (const path of ['', 'docs/', 'docs', 'a.html', 'A.HTM'])
		expect(isPagePath(path), path).toBe(true);
	for (const path of ['a.md', 'docs/plan.pdf', 'x.d.ts'])
		expect(isPagePath(path), path).toBe(false);
});
