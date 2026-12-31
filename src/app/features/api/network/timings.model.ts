import { type HttpTimings } from '../../../ipc/ipc.model.ts';

/** The stages of an answer, in the order they happen. */
const STAGES = [
	'earlier',
	'lookup',
	'connect',
	'tls',
	'send',
	'wait',
	'download',
] as const;

export type Stage = (typeof STAGES)[number];

/** A stage of an answer, and where it is in the whole. */
export interface StageTime {
	ms: number;
	stage: Stage;
	/** How long passed before it. */
	startMs: number;
}

/**
 * The stages of an answer that were measured, one after the other. The ones that did not
 * happen are not there: a connection that was used again was not made again.
 *
 * @param timings - what was measured; an answer of before has none
 *
 * @returns the stages
 */
export const stagesOf = (timings: HttpTimings | undefined): StageTime[] => {
	const found: StageTime[] = [];
	let startMs = 0;

	for (const stage of STAGES) {
		const ms = timings?.[`${stage}Ms`];

		if (ms === undefined) continue;
		found.push({ ms, stage, startMs });
		startMs += ms;
	}

	return found;
};

/** What an answer tells of how long it took. */
interface Timed {
	elapsedMs: number;
	firstByteMs: number;
	timings?: HttpTimings;
}

/**
 * The stages of an answer. One with nothing measured by stage still tells when it began
 * to come: the wait, and the download.
 *
 * @param answer - the answer
 *
 * @returns the stages
 */
export const stagesOfAnswer = (answer: Timed): StageTime[] => {
	const measured = stagesOf(answer.timings);

	if (measured.length > 0) return measured;

	const wait = Math.min(answer.firstByteMs, answer.elapsedMs);

	return [
		{ ms: wait, stage: 'wait', startMs: 0 },
		{ ms: answer.elapsedMs - wait, stage: 'download', startMs: wait },
	];
};

/**
 * The stage most of the time went in.
 *
 * @param stages - the stages
 *
 * @returns the stage, and its share of them all from 0 to 1; nothing when no time passed
 */
export const slowestOf = (
	stages: readonly StageTime[],
): { share: number; stage: Stage } | null => {
	const total = stages.reduce((sum, { ms }) => sum + ms, 0);
	const [most] = stages.toSorted((one, other) => other.ms - one.ms);

	return most && total > 0
		? { share: most.ms / total, stage: most.stage }
		: null;
};

const ENCODER = new TextEncoder();

/**
 * How many bytes the headers of an answer are, as they came on the wire.
 *
 * @param headers - the headers
 *
 * @returns the bytes
 */
export const headersBytes = (
	headers: ReadonlyArray<readonly [name: string, value: string]>,
) =>
	headers.reduce(
		(sum, [name, value]) =>
			sum + ENCODER.encode(`${name}: ${value}\r\n`).length,
		0,
	);

/** How the times of the answers of a request are spread. */
export interface Spread {
	maxMs: number;
	medianMs: number;
	minMs: number;
}

/**
 * How the times of some answers are spread.
 *
 * @param times - how long each took
 *
 * @returns the least, the one in the middle and the most; nothing with fewer than two
 */
export const spreadOf = (times: readonly number[]): Spread | null => {
	if (times.length < 2) return null;

	const sorted = times.toSorted((one, other) => one - other);
	const middle = Math.floor(sorted.length / 2);

	return {
		maxMs: sorted.at(-1) ?? 0,
		medianMs:
			sorted.length % 2 === 0
				? ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
				: (sorted[middle] ?? 0),
		minMs: sorted[0] ?? 0,
	};
};
