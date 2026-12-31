import { describe, expect, test } from 'vitest';
import {
	forgetPlace,
	leavePlace,
	notePlace,
	type Place,
	PLACES_KEPT,
	readPlaces,
} from './places.model.ts';

const API: Place = { kind: 'agent', path: 'D:/work/api' };
const WEB: Place = { kind: 'terminal', path: 'D:/work/web' };

describe('the last folders', () => {
	test('the one just used goes first, once, as it was used now', () => {
		expect(
			notePlace([WEB, API], {
				kind: 'terminal',
				path: 'd:\\Work\\API\\',
			}),
		).toStrictEqual([{ kind: 'terminal', path: 'd:\\Work\\API\\' }, WEB]);
	});

	test('no more than so many are kept', () => {
		const many = Array.from({ length: PLACES_KEPT }, (_, at): Place => ({
			kind: 'terminal',
			path: `D:/f${at}`,
		}));
		const kept = notePlace(many, API);

		expect(kept).toHaveLength(PLACES_KEPT);
		expect(kept[0]).toBe(API);
	});

	test('a terminal closed where an agent was does not change how it opens', () => {
		expect(leavePlace([WEB, API], 'D:/work/api')).toStrictEqual([API, WEB]);
		expect(leavePlace([WEB], 'D:/new')).toStrictEqual([
			{ kind: 'terminal', path: 'D:/new' },
			WEB,
		]);
	});

	test('one is taken out, however it is written', () => {
		expect(forgetPlace([API, WEB], 'd:\\work\\api')).toStrictEqual([WEB]);
	});

	test('what was kept wrong is passed over', () => {
		expect(
			readPlaces([
				null,
				3,
				{},
				{ path: '' },
				{ kind: 'x', path: 'D:/a' },
			]),
		).toStrictEqual([{ kind: 'terminal', path: 'D:/a' }]);
		expect(readPlaces([])).toStrictEqual([]);
		expect(readPlaces(null)).toBeUndefined();
		expect(readPlaces('D:/a')).toBeUndefined();
	});
});
