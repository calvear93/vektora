import { type Performance } from '../../ipc/ipc.model.ts';
import { cpuShare } from './status.model.ts';

/** How long what was measured is kept to be drawn, in milliseconds. */
export const SPAN = 120_000;

/** What everything took at one moment: the app and its terminals together. */
export interface Sample {
	/** When it was measured, in milliseconds. */
	at: number;
	bytes: number;
	/** The share of all the processors since the measure before; 100 is all of them. */
	cpu: number;
}

/** A measure, and when it was taken. */
export interface Measure {
	at: number;
	taken: Performance;
}

/** A point of a chart. */
export interface Point {
	at: number;
	value: number;
}

/**
 * What everything took between two measures. A terminal that was opened or closed in
 * between has no share: only what was there both times can be compared.
 *
 * @param before - the measure before
 * @param now - the measure now
 *
 * @returns the sample
 */
export const sampleOf = (before: Measure, now: Measure): Sample => {
	const elapsed = now.at - before.at;
	const share = (
		earlier: { cpuMs: number } | undefined,
		usage: { cpuMs: number },
	) => cpuShare(earlier, usage, elapsed, now.taken.cores) ?? 0;

	return {
		at: now.at,
		bytes: now.taken.sessions.reduce(
			(sum, { bytes }) => sum + bytes,
			now.taken.app.bytes,
		),
		cpu: now.taken.sessions.reduce(
			(sum, session) =>
				sum +
				share(
					before.taken.sessions.find(({ id }) => id === session.id),
					session,
				),
			share(before.taken.app, now.taken.app),
		),
	};
};

/**
 * Adds a sample to the ones there are, without those too old to be drawn. One of them
 * is left past the edge, for the line to come in from it.
 *
 * @param samples - the samples, the oldest first
 * @param sample - the new one
 *
 * @returns the samples to draw
 */
export const addSample = (
	samples: readonly Sample[],
	sample: Sample,
): Sample[] => {
	const all = [...samples, sample];
	const first = all.findIndex(({ at }) => at >= sample.at - SPAN);

	return all.slice(Math.max(0, first - 1));
};

/**
 * Adds to the samples of each terminal what it took between two measures. One that
 * ended goes away with its samples.
 *
 * @param samples - the samples of each terminal, by its id
 * @param before - the measure before
 * @param now - the measure now
 *
 * @returns the samples of the terminals there are
 */
export const sessionSamples = (
	samples: Readonly<Record<number, Sample[]>>,
	before: Measure,
	now: Measure,
): Record<number, Sample[]> =>
	Object.fromEntries(
		now.taken.sessions.map((session) => {
			const cpu = cpuShare(
				before.taken.sessions.find(({ id }) => id === session.id),
				session,
				now.at - before.at,
				now.taken.cores,
			);
			const kept = samples[session.id] ?? [];

			return [
				session.id,
				cpu === undefined
					? kept
					: addSample(kept, {
							at: now.at,
							bytes: session.bytes,
							cpu,
						}),
			];
		}),
	);

/**
 * What several terminals took together, moment by moment: the panes of a tab.
 *
 * @param samples - the samples of each of them
 *
 * @returns their sum, the oldest first
 */
export const sumSamples = (samples: ReadonlyArray<readonly Sample[]>) => {
	const sums = new Map<number, Sample>();

	for (const { at, bytes, cpu } of samples.flat()) {
		const sum = sums.get(at);

		sums.set(at, {
			at,
			bytes: bytes + (sum?.bytes ?? 0),
			cpu: cpu + (sum?.cpu ?? 0),
		});
	}

	return [...sums.values()].toSorted((one, other) => one.at - other.at);
};

/**
 * What some of the terminals take now, together: the panes of a tab.
 *
 * @param now - the measure now
 * @param ids - the ids of the terminals
 *
 * @returns how many processes they run and how much memory they take; nothing when none
 *   of them was measured
 */
export const totalOf = (now: Measure | undefined, ids: readonly number[]) => {
	const mine = now?.taken.sessions.filter(({ id }) => ids.includes(id)) ?? [];

	return mine.length === 0
		? null
		: {
				bytes: mine.reduce((sum, { bytes }) => sum + bytes, 0),
				processes: mine.reduce(
					(sum, { processes }) => sum + processes,
					0,
				),
			};
};

/** What a scale may end at, times a power of ten. */
const STEPS = [1, 2, 4, 5, 10];

/**
 * Where the scale of a chart ends: a round number the highest value fits under, and
 * whose half is round too.
 *
 * @param highest - the highest value
 * @param least - the least it may end at, for what is little to be seen as little
 *
 * @returns the end of the scale
 */
export const scaleTop = (highest: number, least: number) => {
	if (highest <= least) return least;

	const power = 10 ** Math.floor(Math.log10(highest));
	const step = STEPS.find((one) => one * power >= highest) ?? 10;

	return step * power;
};

/**
 * The line of a chart, as the path of an SVG: time from the start of the span to the
 * last point, and the value from the base up.
 *
 * @param points - the points, the oldest first
 * @param top - where the scale ends
 * @param size - how wide and how tall it is drawn, and the time that fits in it
 *
 * @returns the path of the line, and that of the area under it; empty without two points
 */
export const chartPaths = (
	points: readonly Point[],
	top: number,
	{
		height,
		span = SPAN,
		width,
	}: { height: number; width: number; span?: number },
) => {
	const last = points.at(-1);

	if (!last || points.length < 2) return { area: '', line: '' };

	const places = points.map(({ at, value }) => {
		const x = width * (1 - (last.at - at) / span);
		const y = height * (1 - Math.min(1, Math.max(0, value / top)));

		return `${x.toFixed(1)} ${y.toFixed(1)}`;
	});
	const line = `M${places.join('L')}`;
	const [start] = places[0].split(' ');

	return { area: `${line}L${width} ${height}L${start} ${height}Z`, line };
};

/**
 * The point nearest to a place of the chart.
 *
 * @param points - the points, the oldest first
 * @param share - the place, from 0 (the start of the span) to 1 (now)
 *
 * @returns the point, how long before the last one it was, and its place
 */
export const pointAt = (points: readonly Point[], share: number) => {
	const last = points.at(-1);

	if (!last) return undefined;

	const wanted = last.at - (1 - share) * SPAN;
	const point = points.reduce((best, other) =>
		Math.abs(other.at - wanted) < Math.abs(best.at - wanted) ? other : best,
	);
	const ago = last.at - point.at;

	return ago > SPAN ? undefined : { ago, point, share: 1 - ago / SPAN };
};
