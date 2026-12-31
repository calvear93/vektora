import { describe, expect, test } from 'vitest';
import {
	boundLoad,
	failedShare,
	LOAD_DEFAULTS,
	LOAD_LIMITS,
	secondsCsv,
	shapeOf,
	usersAt,
} from './load.model.ts';

const at = (settings: Parameters<typeof usersAt>[0], seconds: number[]) =>
	seconds.map((second) => usersAt(settings, second));

describe('who asks in a try, and when', () => {
	test('in one of load they come in little by little, and stay', () => {
		const load = {
			kind: 'load',
			rampSeconds: 20,
			seconds: 60,
			users: 10,
		} as const;

		expect(at(load, [0, 10, 20, 59])).toStrictEqual([1, 5, 10, 10]);
		expect(usersAt({ ...load, rampSeconds: 0 }, 0)).toBe(10);
	});

	test('in one of stress there are more at each step', () => {
		expect(
			at(
				{ kind: 'stress', rampSeconds: 0, seconds: 50, users: 10 },
				[0, 9, 10, 25, 49, 50],
			),
		).toStrictEqual([2, 2, 4, 6, 10, 10]);
	});

	test('in a spike there are a few, then all, then a few again', () => {
		const spike = {
			kind: 'spike',
			rampSeconds: 0,
			seconds: 30,
			users: 30,
		} as const;

		expect(at(spike, [0, 9, 10, 19, 20, 29])).toStrictEqual([
			3, 3, 30, 30, 3, 3,
		]);
		expect(usersAt({ ...spike, users: 4 }, 0)).toBe(1);
	});

	test('in one of smoke there is one alone', () => {
		expect(usersAt({ ...LOAD_DEFAULTS.smoke, users: 40 }, 3)).toBe(1);
	});

	test('its shape is drawn from its start to its end', () => {
		const shape = shapeOf(LOAD_DEFAULTS.spike, 6);

		expect(shape).toStrictEqual([2, 2, 20, 20, 2, 2]);
	});
});

test('the share that failed has one decimal, and none of nothing is none', () => {
	expect(failedShare(200, 3)).toBe(1.5);
	expect(failedShare(3, 1)).toBe(33.3);
	expect(failedShare(0, 0)).toBe(0);
});

test('its seconds are a table of numbers, with a row for each', () => {
	expect(
		secondsCsv([
			{
				done: 4,
				failed: 1,
				medianMs: 12,
				p95Ms: 30,
				second: 0,
				users: 2,
			},
		]),
	).toBe('second,users,done,failed,median_ms,p95_ms\n0,2,4,1,12,30\n');
});

test('a try is kept within what it may be', () => {
	expect(
		boundLoad({ kind: 'load', rampSeconds: 90, seconds: 5000, users: 900 }),
	).toStrictEqual({
		kind: 'load',
		rampSeconds: 90,
		seconds: LOAD_LIMITS.seconds,
		users: LOAD_LIMITS.users,
	});
	expect(
		boundLoad({ kind: 'load', rampSeconds: 40, seconds: 0, users: 0 }),
	).toStrictEqual({ kind: 'load', rampSeconds: 1, seconds: 1, users: 1 });
	expect(boundLoad({ ...LOAD_DEFAULTS.smoke, users: 30 }).users).toBe(1);
});
