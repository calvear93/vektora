import { describe, expect, test } from 'vitest';
import { momentOf, reportedLimits, withReport } from './usage-report.model.ts';

// a Saturday, at noon
const NOW = new Date(2026, 11, 26, 12).getTime();
const at = (...parts: [number, number, number, number, number?]) =>
	new Date(...parts).getTime();

describe('when a limit starts again', () => {
	test.each([
		['in 2h 10m', NOW + 130 * 60_000],
		['in 3 days', NOW + 3 * 86_400_000],
		['3:59pm', at(2026, 11, 26, 15, 59)],
		['9am', at(2026, 11, 27, 9)],
		['Mon 9am', at(2026, 11, 28, 9)],
		['Sat 9am', at(2027, 0, 2, 9)],
		['Dec 29 at 12am', at(2026, 11, 29, 0)],
		['Jan 2, 3pm', at(2027, 0, 2, 15)],
	])('«%s»', (text, moment) => {
		expect(momentOf(text, NOW)).toBe(moment);
	});

	test('what is not a time is none', () => {
		expect(momentOf('soon', NOW)).toBeUndefined();
	});
});

describe('what Claude says of the usage', () => {
	test('each limit is taken with its share and its time', () => {
		expect(
			reportedLimits(
				[
					'Current session: 12% used · resets 3pm (America/Santiago)',
					'Current week (all models): 40.5% used · resets Dec 29 at 9am (America/Santiago)',
					'Current week (Sonnet only)',
					'  7% used',
				].join('\n'),
				NOW,
			),
		).toStrictEqual([
			{
				id: 'five_hour',
				percent: 12,
				resetsAt: at(2026, 11, 26, 15) / 1000,
			},
			{
				id: 'seven_day',
				percent: 40.5,
				resetsAt: at(2026, 11, 29, 9) / 1000,
			},
			{ id: 'seven_day_sonnet', percent: 7, resetsAt: undefined },
		]);
	});

	test('of an account with no limits, nothing is', () => {
		expect(
			reportedLimits('Estimated cost: $0.00\nUsage: 0 input', NOW),
		).toStrictEqual([]);
	});

	test('it counts over what was known, also when it is less', () => {
		const resetsAt = NOW / 1000 + 7200;

		expect(
			withReport(
				[
					{ id: 'five_hour', percent: 60, resetsAt },
					{ id: 'seven_day_opus', percent: 5, resetsAt },
				],
				[{ id: 'five_hour', percent: 20, resetsAt: resetsAt + 40 }],
				NOW,
			),
		).toStrictEqual([
			{ id: 'five_hour', percent: 20, resetsAt },
			{ id: 'seven_day_opus', percent: 5, resetsAt },
		]);
	});
});
