import { type UsageLimit } from '../../ipc/ipc.model.ts';

/** The limit of the hours of work in a row: the one a person runs into first. */
export const SESSION_LIMIT = 'five_hour';

/** The limit of the week, for every model together. */
export const WEEK_LIMIT = 'seven_day';

/** From how much of a limit it is worth a look, and from how much it is about to end. */
const HIGH = 75;
const CRITICAL = 90;

/** How a limit is named: one of the two everyone has, or one of a model. */
export type LimitName =
	| { kind: 'other'; name: string }
	| { kind: 'session' }
	| { kind: 'week'; model?: string };

/**
 * Which limit it is, from how its tool calls it. The ones that are not known are
 * named with their own words, for a new one to be shown the day the tool tells it.
 *
 * @param id - how the tool calls it (`five_hour`, `seven_day`, `seven_day_opus`…)
 *
 * @returns its name
 */
export const limitName = (id: string): LimitName => {
	if (id === SESSION_LIMIT) return { kind: 'session' };
	if (id === WEEK_LIMIT) return { kind: 'week' };

	const words = (text: string) => {
		const spaced = text.replaceAll('_', ' ').trim();

		return spaced.charAt(0).toUpperCase() + spaced.slice(1);
	};

	return id.startsWith(`${WEEK_LIMIT}_`)
		? { kind: 'week', model: words(id.slice(WEEK_LIMIT.length + 1)) }
		: { kind: 'other', name: words(id) };
};

/**
 * The limits that still count: one whose time to start again has come says nothing
 * of the new one.
 *
 * @param limits - the limits, as they were told
 * @param now - the time, in milliseconds
 *
 * @returns the ones that count
 */
export const currentLimits = (limits: readonly UsageLimit[], now: number) =>
	limits.filter(({ resetsAt }) => resetsAt === 0 || resetsAt * 1000 > now);

/**
 * Puts together what is known of the limits and what an agent just told. Every agent
 * tells the same ones, but one that has been still tells what it knew back then: of
 * the same stretch of time, the one that is more used is the later one.
 *
 * @param known - the limits known until now
 * @param told - the ones just told
 * @param now - the time, in milliseconds
 *
 * @returns the limits: the session first, then the week, then the rest
 */
export const mergeLimits = (
	known: readonly UsageLimit[],
	told: readonly UsageLimit[],
	now: number,
): UsageLimit[] => {
	const merged = new Map(
		currentLimits(known, now).map((limit) => [limit.id, limit]),
	);

	for (const limit of currentLimits(told, now)) {
		const before = merged.get(limit.id);
		const isOlder =
			before &&
			(limit.resetsAt < before.resetsAt ||
				(limit.resetsAt === before.resetsAt &&
					limit.resetsAt > 0 &&
					limit.percent < before.percent));

		if (!isOlder) merged.set(limit.id, limit);
	}

	const order = (id: string) =>
		[SESSION_LIMIT, WEEK_LIMIT].indexOf(id) + 1 || 3;

	return [...merged.values()].toSorted(
		(a, b) => order(a.id) - order(b.id) || a.id.localeCompare(b.id),
	);
};

/**
 * How long is left until a moment, in the largest unit that says it well.
 *
 * @param at - the moment, in milliseconds
 * @param now - the time, in milliseconds
 *
 * @returns how much and of what: minutes, hours or days
 */
export const timeLeft = (at: number, now: number) => {
	const minutes = Math.max(1, Math.round((at - now) / 60_000));

	if (minutes < 60) return { count: minutes, unit: 'minute' } as const;
	if (minutes < 48 * 60)
		return { count: Math.round(minutes / 60), unit: 'hour' } as const;

	return { count: Math.round(minutes / (24 * 60)), unit: 'day' } as const;
};

/**
 * How a share of a limit is painted.
 *
 * @param percent - the share taken, from 0 to 100
 *
 * @returns the tone
 */
export const usageTone = (percent: number) => {
	if (percent >= CRITICAL) return 'danger';

	return percent >= HIGH ? 'warning' : 'brand';
};
