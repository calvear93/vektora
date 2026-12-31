import { type TaskInfo, type TreeUsage } from '../../ipc/ipc.model.ts';

const MEGABYTE = 1024 ** 2;

/** From how many megabytes on it is told in gigabytes. */
const MANY = 1000;

/**
 * An amount of memory in the unit it is read best in: megabytes, or gigabytes with one
 * decimal.
 *
 * @param bytes - the amount
 *
 * @returns the figure and its unit
 */
export const memoryFigure = (bytes: number) => {
	const megabytes = Math.round(bytes / MEGABYTE);

	return megabytes < MANY
		? { unit: 'MB', value: megabytes }
		: { unit: 'GB', value: Math.round((megabytes / 1024) * 10) / 10 };
};

/** How much text there is. */
export interface TextCount {
	characters: number;
	lines: number;
	words: number;
}

/**
 * Counts the words, the lines and the characters of a text. A word is what stands
 * between white space.
 *
 * @param text - the text
 *
 * @returns its count
 */
export const countText = (text: string): TextCount => {
	const trimmed = text.trim();

	return {
		characters: text.length,
		lines: text === '' ? 0 : text.split('\n').length,
		words: trimmed === '' ? 0 : trimmed.split(/\s+/u).length,
	};
};

/**
 * How busy a tree of processes was between two measures: the share it took of all the
 * processors of the computer, where 100 is every one of them in full.
 *
 * @param before - the measure before; none for the first one
 * @param now - the measure now
 * @param elapsedMs - the time between them, in milliseconds
 * @param cores - how many processors there are
 *
 * @returns the share, as a percentage; nothing while there is one measure only
 */
export const cpuShare = (
	before: Pick<TreeUsage, 'cpuMs'> | undefined,
	now: Pick<TreeUsage, 'cpuMs'>,
	elapsedMs: number,
	cores: number,
) => {
	if (!before || elapsedMs <= 0) return undefined;

	// a process that ended takes its time with it: the sum may go down
	return (
		(Math.max(0, now.cpuMs - before.cpuMs) /
			elapsedMs /
			Math.max(1, cores)) *
		100
	);
};

/**
 * The task the status bar tells of: one that runs now, or else the one that is due
 * first.
 *
 * @param tasks - what the schedule says of each task
 * @param now - the time now
 *
 * @returns the task and when it runs; nothing when none is due
 */
export const nextTask = (tasks: readonly TaskInfo[], now: number) => {
	const running = tasks.find((task) => task.running);

	if (running) return { id: running.id, at: now, isRunning: true };

	const [first] = tasks
		.flatMap(({ id, next }) => {
			const at = next ? Date.parse(next) : Number.NaN;

			return at > now ? [{ id, at, isRunning: false }] : [];
		})
		.sort((one, other) => one.at - other.at);

	return first as typeof first | undefined;
};

/**
 * A time as a person reads it, in one unit or two: seconds, minutes and seconds, or
 * hours and minutes.
 *
 * @param elapsed - the time, in milliseconds
 *
 * @returns its parts, the largest first
 */
export const durationParts = (elapsed: number) => {
	const seconds = elapsed / 1000;

	if (seconds < 60)
		return [
			{
				unit: 'second',
				value:
					seconds < 10
						? Math.round(seconds * 10) / 10
						: Math.round(seconds),
			},
		] as const;
	if (seconds < 3600)
		return [
			{ unit: 'minute', value: Math.floor(seconds / 60) },
			{ unit: 'second', value: Math.floor(seconds % 60) },
		] as const;

	return [
		{ unit: 'hour', value: Math.floor(seconds / 3600) },
		{ unit: 'minute', value: Math.floor((seconds % 3600) / 60) },
	] as const;
};
