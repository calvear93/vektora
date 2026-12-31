import {
	type CollectionReport,
	type CollectionResult,
	type CollectionTurn,
} from '../../../ipc/ipc.model.ts';
import {
	type HttpEntry,
	isLiveMethod,
	parseHttpFile,
} from '../../viewers/http/http.model.ts';

/** A file whose requests are run. */
export interface RunFile {
	/** Its path from the folder that is run. */
	name: string;
	path: string;
	requests: HttpEntry[];
	text: string;
}

/** A request of a run, in its order. */
export interface PlannedRequest {
	entry: HttpEntry;
	file: string;
	id: string;
	index: number;
	/** Whether it is run. */
	isOn: boolean;
	/** How many times it goes in each round of a try of load; once, unless it is said. */
	weight?: number;
}

/** A row of what came of a run. */
export type ResultRow =
	| {
			failed: number;
			id: string;
			iteration: number;
			kind: 'pass';
			row: number;
	  }
	| {
			id: string;
			kind: 'result';
			position: number;
			result: CollectionResult;
	  };

/**
 * What a file has to run.
 *
 * @param name - its path from the folder that is run
 * @param path - its path
 * @param text - its text
 *
 * @returns the file, with its requests
 */
export const runFile = (name: string, path: string, text: string): RunFile => ({
	name,
	path,
	requests: parseHttpFile(text).requests,
	text,
});

/**
 * The requests to run, file after file. What stays connected is there, and is not run.
 * What was chosen before stays so when the files are read again.
 *
 * @param files - the files
 * @param before - the requests as they were
 *
 * @returns the requests, in order
 */
export const planOf = (
	files: readonly RunFile[],
	before: readonly PlannedRequest[] = [],
): PlannedRequest[] => {
	const all = files.flatMap(({ name: file, requests }) =>
		requests.map((entry, index) => ({
			entry,
			file,
			// its name tells it: its place changes when another one goes before it
			id: `${file}#${entry.name}#${requests.slice(0, index).filter(({ name }) => name === entry.name).length}`,
			index,
			isOn: !isLiveMethod(entry.method),
		})),
	);
	const place = new Map(before.map(({ id }, at) => [id, at]));
	const held = new Map(before.map((one) => [one.id, one]));

	return all
		.map((one) => ({
			...one,
			isOn: held.get(one.id)?.isOn ?? one.isOn,
			weight: held.get(one.id)?.weight,
		}))
		.toSorted(
			(a, b) =>
				(place.get(a.id) ?? Infinity) - (place.get(b.id) ?? Infinity) ||
				0,
		);
};

/**
 * The requests of a round of a try of load, each as many times as it weighs. They go
 * around, one of each, so the ones that weigh more are spread and not one after another.
 *
 * @param plan - the requests, in order
 *
 * @returns the ones that are sent, in order
 */
export const roundOf = (plan: readonly PlannedRequest[]) => {
	const on = plan.filter(({ isOn }) => isOn);
	const turns = Math.max(0, ...on.map(({ weight = 1 }) => weight));

	return Array.from({ length: turns }, (_, turn) =>
		on.filter(({ weight = 1 }) => weight > turn),
	).flat();
};

/**
 * Moves a request to another place of the run.
 *
 * @param plan - the requests, in order
 * @param id - the one that moves
 * @param before - the place of the one it goes before, as they are now
 *
 * @returns the requests, in order
 */
export const movePlanned = (
	plan: readonly PlannedRequest[],
	id: string,
	before: number,
) => {
	const from = plan.findIndex((one) => one.id === id);
	const moved = plan[from];

	if (!moved) return [...plan];

	return plan
		.toSpliced(from, 1)
		.toSpliced(before > from ? before - 1 : before, 0, moved);
};

/** Which time of a run a result is of: its repetition, and its row of data. */
const passOf = ({ iteration, row }: CollectionTurn) => `${iteration}:${row}`;

/**
 * The rows of what came of a run. One that goes more than once has each time under its
 * own heading.
 *
 * @param results - how each request went, in order
 * @param isFailedOnly - whether only the ones that failed are asked for
 *
 * @returns the rows
 */
export const resultRows = (
	results: readonly CollectionResult[],
	isFailedOnly = false,
): ResultRow[] => {
	const failed = new Map<string, number>();

	for (const result of results)
		failed.set(
			passOf(result),
			(failed.get(passOf(result)) ?? 0) +
				Number(result.outcome === 'failed'),
		);

	const rows: ResultRow[] = [];
	let last = '';

	for (const [position, result] of results.entries()) {
		if (isFailedOnly && result.outcome !== 'failed') continue;

		const pass = passOf(result);

		if (failed.size > 1 && pass !== last)
			rows.push({
				failed: failed.get(pass) ?? 0,
				id: `pass:${pass}`,
				iteration: result.iteration,
				kind: 'pass',
				row: result.row,
			});

		last = pass;
		rows.push({
			id: `${pass}:${position}`,
			kind: 'result',
			position,
			result,
		});
	}

	return rows;
};

/**
 * Puts what came of running again the ones that failed in its place, so that the run
 * is told whole.
 *
 * @param before - how the run went
 * @param again - how the ones that went again did
 *
 * @returns how it all went
 */
export const mergeReports = (
	before: CollectionReport,
	again: CollectionReport,
): CollectionReport => {
	const key = ({ file, index, iteration, row }: CollectionTurn) =>
		JSON.stringify([file, index, iteration, row]);
	const fresh = new Map(again.results.map((result) => [key(result), result]));
	const results = before.results.map(
		(result) => fresh.get(key(result)) ?? result,
	);
	const count = (outcome: CollectionResult['outcome']) =>
		results.filter((result) => result.outcome === outcome).length;
	const tests = results.flatMap((result) => result.tests);
	const testsPassed = tests.filter(({ passed }) => passed).length;

	return {
		...before,
		elapsedMs: before.elapsedMs + again.elapsedMs,
		end: again.end === 'done' ? before.end : again.end,
		failed: count('failed'),
		passed: count('passed'),
		results,
		skipped: count('skipped'),
		testsFailed: tests.length - testsPassed,
		testsPassed,
	};
};
