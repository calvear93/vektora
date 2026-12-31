import { describe, expect, test } from 'vitest';
import {
	addSample,
	chartPaths,
	type Measure,
	pointAt,
	sampleOf,
	scaleTop,
	SPAN,
	sessionSamples,
	sumSamples,
} from './performance.model.ts';

const measure = (
	at: number,
	app: number,
	sessions: Record<number, number>,
): Measure => ({
	at,
	taken: {
		app: { bytes: 100, cpuMs: app, processes: 1 },
		cores: 8,
		sessions: Object.entries(sessions).map(([id, cpuMs]) => ({
			id: Number(id),
			bytes: 10,
			cpuMs,
			processes: 1,
		})),
	},
});

describe('what everything takes', () => {
	test('is the app and its terminals together', () => {
		expect(
			sampleOf(measure(0, 0, { 1: 0 }), measure(1000, 100, { 1: 500 })),
		).toStrictEqual({ at: 1000, bytes: 110, cpu: 7.5 });
	});

	test('a terminal opened or closed in between makes no peak', () => {
		const opened = sampleOf(
			measure(0, 0, {}),
			measure(1000, 100, { 1: 90_000 }),
		);
		const closed = sampleOf(
			measure(0, 0, { 1: 90_000 }),
			measure(1000, 100, {}),
		);

		expect([opened.cpu, closed.cpu]).toStrictEqual([1.25, 1.25]);
	});
});

describe('the samples that are kept', () => {
	test('are those of the span, and one before it', () => {
		const old = [0, 1000, 2000].map((at) => ({ at, bytes: 1, cpu: 1 }));
		const kept = addSample(old, { at: SPAN + 1500, bytes: 1, cpu: 1 });

		expect(kept.map(({ at }) => at)).toStrictEqual([
			1000,
			2000,
			SPAN + 1500,
		]);
	});
});

describe('a chart', () => {
	test.each([
		[3, 25, 25],
		[26, 25, 40],
		[101, 25, 200],
		[384, 100, 400],
		[950, 100, 1000],
	])('of %d ends at a round number', (highest, least, top) => {
		expect(scaleTop(highest, least)).toBe(top);
	});

	test('has the last point at its end, and never leaves it', () => {
		const points = [
			{ at: 0, value: 0 },
			{ at: SPAN / 2, value: 50 },
			{ at: SPAN, value: 500 },
		];

		expect(
			chartPaths(points, 100, { height: 10, width: 100 }),
		).toStrictEqual({
			area: 'M0.0 10.0L50.0 5.0L100.0 0.0L100 10L0.0 10Z',
			line: 'M0.0 10.0L50.0 5.0L100.0 0.0',
		});
		expect(chartPaths([], 100, { height: 10, width: 100 }).line).toBe('');
	});

	test('tells the point nearest to the pointer', () => {
		const points = [
			{ at: 0, value: 1 },
			{ at: SPAN / 2, value: 2 },
			{ at: SPAN, value: 3 },
		];

		expect(pointAt(points, 0.6)).toStrictEqual({
			ago: SPAN / 2,
			point: points[1],
			share: 0.5,
		});
		expect(pointAt([], 0.6)).toBeUndefined();
	});
});

describe('the samples of each terminal', () => {
	const taken = (at: number, sessions: Array<[number, number, number]>) => ({
		at,
		taken: {
			app: { bytes: 0, cpuMs: 0, processes: 1 },
			cores: 8,
			sessions: sessions.map(([id, bytes, cpuMs]) => ({
				bytes,
				cpuMs,
				id,
				processes: 1,
			})),
		},
	});

	test('begin with the second measure of it, and end with it', () => {
		const first = taken(0, [[1, 10, 0]]);
		const second = taken(1000, [
			[1, 20, 500],
			[2, 5, 100],
		]);
		const one = sessionSamples({}, first, second);

		expect(one).toEqual({ 1: [{ at: 1000, bytes: 20, cpu: 6.25 }], 2: [] });
		expect(sessionSamples(one, second, taken(2000, [[2, 6, 300]]))).toEqual(
			{ 2: [{ at: 2000, bytes: 6, cpu: 2.5 }] },
		);
	});

	test('of a tab are the sum of its panes, moment by moment', () => {
		expect(
			sumSamples([
				[
					{ at: 1, bytes: 10, cpu: 1 },
					{ at: 2, bytes: 10, cpu: 2 },
				],
				[{ at: 2, bytes: 5, cpu: 3 }],
			]),
		).toEqual([
			{ at: 1, bytes: 10, cpu: 1 },
			{ at: 2, bytes: 15, cpu: 5 },
		]);
	});
});
