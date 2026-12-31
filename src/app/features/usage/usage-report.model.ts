import { type UsageLimit } from '../../ipc/ipc.model.ts';
import { currentLimits, SESSION_LIMIT, WEEK_LIMIT } from './usage.model.ts';

/** A limit as Claude says it, with the time it starts again when it could be read. */
export interface ReportedLimit {
	id: string;
	percent: number;
	/** In seconds since 1970. */
	resetsAt?: number;
}

const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const DAYS = 'sun mon tue wed thu fri sat'.split(' ');
const UNITS: Readonly<Record<string, number>> = {
	d: 86_400_000,
	h: 3_600_000,
	m: 60_000,
};

/**
 * When something Claude says will happen: `in 2h 10m`, `3:59pm`, `Mon 9am`,
 * `Dec 29 at 3pm`. It says it in the time of this machine.
 *
 * @param text - what it says
 * @param now - the time, in milliseconds
 *
 * @returns the moment, in milliseconds; nothing when it cannot be told
 */
export const momentOf = (text: string, now: number) => {
	const said = text.toLowerCase();
	const left = /\bin (?<parts>\d.*)/u.exec(said)?.groups?.parts;

	if (left) {
		const total = [
			...left.matchAll(/\b(?<count>\d{1,4}) ?(?<unit>[dhm])/gu),
		]
			.map(({ groups }) => Number(groups!.count) * UNITS[groups!.unit]!)
			.reduce((sum, part) => sum + part, 0);

		return total > 0 ? now + total : undefined;
	}

	const clock =
		/\b(?<hour>\d{1,2})(?::(?<minute>\d{2}))?\s*(?<half>am|pm)\b/u.exec(
			said,
		)?.groups;

	if (!clock) return undefined;

	const at = new Date(now);
	const hour = Number(clock.hour);

	at.setHours(
		(hour % 12) + (clock.half === 'pm' ? 12 : 0),
		Number(clock.minute ?? 0),
		0,
		0,
	);

	const date = /\b(?<month>[a-z]{3})[a-z]*\s+(?<day>\d{1,2})\b/u.exec(
		said,
	)?.groups;
	const month = MONTHS.indexOf(date?.month ?? '');

	if (date && month !== -1) {
		at.setMonth(month, Number(date.day));
		// one of January, told in December
		if (at.getTime() < now - 86_400_000)
			at.setFullYear(at.getFullYear() + 1);

		return at.getTime();
	}

	const weekday = DAYS.findIndex((day) =>
		new RegExp(String.raw`\b${day}`, 'u').test(said),
	);

	if (weekday !== -1)
		at.setDate(at.getDate() + ((weekday - at.getDay() + 7) % 7));
	if (at.getTime() <= now)
		at.setDate(at.getDate() + (weekday === -1 ? 1 : 7));

	return at.getTime();
};

/** The limits Claude names, by how it names them. */
const LIMIT = /current (?<kind>session|week)(?:\s*\((?<what>[^)]*)\))?/giu;

/**
 * The limits in what Claude says of the usage. It is written for a person to read, so
 * only what is surely there is taken: a limit it names, with its share right after.
 *
 * @param report - what it says
 * @param now - the time, in milliseconds
 *
 * @returns the limits; none when it says nothing of them
 */
export const reportedLimits = (
	report: string,
	now: number,
): ReportedLimit[] => {
	const found = [...report.matchAll(LIMIT)];

	return found.flatMap(({ groups, index }, at) => {
		const part = report.slice(index, found[at + 1]?.index);
		const percent = /\b(?<share>\d{1,3}(?:\.\d{1,3})?) ?% used/iu.exec(part)
			?.groups?.share;

		if (percent === undefined) return [];

		const when = /resets?\s+(?<when>[^\n(·]+)/iu.exec(part)?.groups?.when;
		const moment = when ? momentOf(when, now) : undefined;
		const what = (groups!.what ?? '').toLowerCase();
		const model = what.replace(/ only$/u, '').replaceAll(/\W+/gu, '_');

		return [
			{
				id:
					groups!.kind!.toLowerCase() === 'session'
						? SESSION_LIMIT
						: what === '' || what.startsWith('all')
							? WEEK_LIMIT
							: `${WEEK_LIMIT}_${model}`,
				percent: Math.min(Number(percent), 100),
				resetsAt: moment && Math.round(moment / 1000),
			},
		];
	});
};

/**
 * What is known of the limits once Claude said them: unlike what an agent tells with an
 * answer, this is what counts now, more or less than what was known.
 *
 * @param known - the limits known until now
 * @param reported - the ones it said
 * @param now - the time, in milliseconds
 *
 * @returns the limits
 */
export const withReport = (
	known: readonly UsageLimit[],
	reported: readonly ReportedLimit[],
	now: number,
): UsageLimit[] => {
	const current = currentLimits(known, now);
	const said = new Map(reported.map((limit) => [limit.id, limit]));
	const before = (id: string) =>
		current.find((limit) => limit.id === id)?.resetsAt ?? 0;

	return [
		...reported.map(({ id, percent, resetsAt }) => ({
			id,
			percent,
			// told by the minute, and by an agent by the second: the same one stays
			resetsAt:
				resetsAt === undefined || Math.abs(resetsAt - before(id)) < 3600
					? before(id)
					: resetsAt,
		})),
		...current.filter(({ id }) => !said.has(id)),
	];
};
