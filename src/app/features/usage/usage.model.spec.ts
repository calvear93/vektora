import { describe, expect, test } from 'vitest';
import {
	currentLimits,
	limitName,
	mergeLimits,
	timeLeft,
	usageTone,
} from './usage.model.ts';

const NOW = 1_000_000;
const SOON = NOW / 1000 + 60;

describe('usage.model', () => {
	// tests
	test('a limit is named by what it is, also one that is not known', () => {
		expect(limitName('five_hour')).toEqual({ kind: 'session' });
		expect(limitName('seven_day')).toEqual({ kind: 'week' });
		expect(limitName('seven_day_fable')).toEqual({
			kind: 'week',
			model: 'Fable',
		});
		expect(limitName('spend_limit')).toEqual({
			kind: 'other',
			name: 'Spend limit',
		});
	});

	test('a limit that started again says nothing any more', () => {
		const limits = [
			{ id: 'over', percent: 90, resetsAt: SOON - 120 },
			{ id: 'on', percent: 10, resetsAt: SOON },
			{ id: 'untold', percent: 5, resetsAt: 0 },
		];

		expect(currentLimits(limits, NOW).map(({ id }) => id)).toEqual([
			'on',
			'untold',
		]);
	});

	test('an agent that was still does not take the usage back', () => {
		const known = [{ id: 'five_hour', percent: 40, resetsAt: SOON }];
		const told = (percent: number, resetsAt: number) =>
			mergeLimits(known, [{ id: 'five_hour', percent, resetsAt }], NOW)[0]
				.percent;

		expect(told(30, SOON)).toBe(40);
		expect(told(55, SOON)).toBe(55);
		// the next stretch starts from nothing
		expect(told(2, SOON + 18_000)).toBe(2);
		expect(told(99, SOON - 30)).toBe(40);
	});

	test('the session goes first, then the week, then the rest', () => {
		const limits = [
			'seven_day_opus',
			'seven_day',
			'a_new_one',
			'five_hour',
		];

		expect(
			mergeLimits(
				[],
				limits.map((id) => ({ id, percent: 1, resetsAt: SOON })),
				NOW,
			).map(({ id }) => id),
		).toEqual(['five_hour', 'seven_day', 'a_new_one', 'seven_day_opus']);
	});

	test('what is left is told in minutes, hours or days', () => {
		const left = (minutes: number) => timeLeft(NOW + minutes * 60_000, NOW);

		expect(left(0)).toEqual({ count: 1, unit: 'minute' });
		expect(left(59)).toEqual({ count: 59, unit: 'minute' });
		expect(left(150)).toEqual({ count: 3, unit: 'hour' });
		expect(left(3 * 24 * 60)).toEqual({ count: 3, unit: 'day' });
	});

	test('a limit stands out as it runs out', () => {
		expect([10, 75, 90].map(usageTone)).toEqual([
			'brand',
			'warning',
			'danger',
		]);
	});
});
