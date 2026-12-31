import { type LoadKind, type LoadSecond } from '../../../ipc/ipc.model.ts';

/** The most a try may be: the core holds to the same. */
export const LOAD_LIMITS = { seconds: 600, users: 100 } as const;

/** The kinds of try, from the lightest. */
export const LOAD_KINDS = ['smoke', 'load', 'stress', 'spike'] as const;

/** How a try is made. */
export interface LoadSettings {
	kind: LoadKind;
	/** How long they take to all be there, in a try of load. */
	rampSeconds: number;
	seconds: number;
	users: number;
}

/** What each kind starts with: small, to be made larger by who knows the server. */
export const LOAD_DEFAULTS: Record<LoadKind, LoadSettings> = {
	load: { kind: 'load', rampSeconds: 10, seconds: 30, users: 10 },
	smoke: { kind: 'smoke', rampSeconds: 0, seconds: 10, users: 1 },
	spike: { kind: 'spike', rampSeconds: 0, seconds: 30, users: 20 },
	stress: { kind: 'stress', rampSeconds: 0, seconds: 60, users: 30 },
};

/** The steps a try of stress climbs in. */
const STEPS = 5;

/**
 * How many ask at a moment of a try, as the core has it: one alone in a try of smoke; in
 * one of load they come in little by little and stay; in one of stress there are more at
 * each step; in a spike a few, then all for the third in the middle, then a few again.
 *
 * @param settings - how the try is made
 * @param second - the moment, in seconds from its start
 *
 * @returns how many
 */
export const usersAt = (
	{ kind, rampSeconds, seconds, users }: LoadSettings,
	second: number,
) => {
	if (kind === 'smoke') return 1;

	if (kind === 'load')
		return second >= Math.min(rampSeconds, seconds)
			? users
			: Math.max(Math.ceil((users * second) / rampSeconds), 1);

	if (kind === 'stress') {
		const step =
			Math.min(Math.floor((second * STEPS) / seconds), STEPS - 1) + 1;

		return Math.ceil((users * step) / STEPS);
	}

	return second >= seconds / 3 && second < (seconds * 2) / 3
		? users
		: Math.max(Math.floor(users / 10), 1);
};

/**
 * How many ask through a try, as points to draw: from its start to its end.
 *
 * @param settings - how the try is made
 * @param points - how many points
 *
 * @returns how many ask at each
 */
export const shapeOf = (settings: LoadSettings, points = 48) =>
	Array.from({ length: points }, (_, at) =>
		usersAt(settings, (settings.seconds * at) / points),
	);

/**
 * The share of what was asked that failed.
 *
 * @param done - how many answers came, failed ones too
 * @param failed - how many of them failed
 *
 * @returns the share, from 0 to 100, with one decimal
 */
export const failedShare = (done: number, failed: number) =>
	done === 0 ? 0 : Math.round((failed / done) * 1000) / 10;

/**
 * How a try went second by second, as a table for a spreadsheet.
 *
 * @param seconds - how each second went
 *
 * @returns the table, as CSV
 */
export const secondsCsv = (seconds: readonly LoadSecond[]) =>
	[
		'second,users,done,failed,median_ms,p95_ms',
		...seconds.map((one) =>
			[
				one.second,
				one.users,
				one.done,
				one.failed,
				one.medianMs,
				one.p95Ms,
			].join(','),
		),
		'',
	].join('\n');

/**
 * The settings of a try, kept within what it may be.
 *
 * @param settings - what was asked
 *
 * @returns the same, with nothing out of its bounds
 */
export const boundLoad = (settings: LoadSettings): LoadSettings => {
	const within = (value: number, most: number) =>
		Math.min(Math.max(Math.round(value) || 1, 1), most);
	const seconds = within(settings.seconds, LOAD_LIMITS.seconds);

	return {
		kind: settings.kind,
		rampSeconds: Math.min(
			Math.max(Math.round(settings.rampSeconds) || 0, 0),
			seconds,
		),
		seconds,
		users:
			settings.kind === 'smoke'
				? 1
				: within(settings.users, LOAD_LIMITS.users),
	};
};
