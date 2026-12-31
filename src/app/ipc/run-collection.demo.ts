import {
	type HttpEntry,
	isLiveMethod,
	parseHttpFile,
} from '../features/viewers/http/http.model.ts';
import {
	type CollectionReport,
	type CollectionResult,
	type CollectionRun,
	type CollectionsBridge,
	type CollectionTurn,
	type HttpBridge,
	type HttpStep,
	type LoadReport,
	type LoadSecond,
} from './ipc.model.ts';
import { AppError } from './app-error.ts';
import { LOAD_LIMITS, usersAt } from '../features/api/run/load.model.ts';

/** How long a request of the preview takes. */
const PACE = 120;

/** The longest pause between two requests, as the core has it. */
const LONGEST = 600_000;

type Row = Record<string, string>;

const wait = (time: number) =>
	new Promise<void>((resolve) => {
		setTimeout(resolve, time);
	});

/** Refuses the files with scripts that nobody said they may run. */
const checkTrust = (files: CollectionRun['files']) => {
	const names = files
		.filter(
			({ text, trusted }) =>
				!trusted &&
				parseHttpFile(text).requests.some(
					({ after, before }) => before !== '' || after !== '',
				),
		)
		.map(({ name }) => name);

	if (names.length > 0)
		throw new Error(
			`these files have scripts or send files, and they are not trusted: ${names.join(', ')}`,
		);
};

/** The rows of a file of data: enough of what the core reads for a preview. */
const readRows = (data: CollectionRun['data']): Row[] => {
	if (!data) return [];

	// the preview has no disk: a file by its path has the rows of the demo
	const text = data.text ?? 'id,name\n1,Ana\n2,Luis\n';

	if (data.name.toLowerCase().endsWith('.json')) {
		const rows = JSON.parse(text) as Array<Record<string, unknown>>;

		return rows.map((row) =>
			Object.fromEntries(
				Object.entries(row).map(([name, value]) => [
					name,
					typeof value === 'string' ? value : JSON.stringify(value),
				]),
			),
		);
	}

	const [head = '', ...lines] = text.trim().split(/\r?\n/u);
	const names = head.split(',');

	return lines.map((line) => {
		const values = line.split(',');

		return Object.fromEntries(
			names.map((name, at) => [name.trim(), values[at]?.trim() ?? '']),
		);
	});
};

/** A file with the values of a row over its variables. */
const withRow = (text: string, row: Row) =>
	[
		text.trimEnd(),
		'',
		// the last one that is said wins, and it is after every request
		'###',
		...Object.entries(row).map(([name, value]) => `@${name} = ${value}`),
	].join('\n');

/** What a request came to, as the core tells it. */
const judge = (
	turn: CollectionTurn,
	entry: HttpEntry,
	steps: readonly HttpStep[],
): CollectionResult => {
	const own = steps.at(-1);
	const { elapsedMs, size, status } = own?.response ?? {
		elapsedMs: 0,
		size: 0,
		status: null,
	};
	const tests = own?.tests ?? [];
	const isBad = tests.length === 0 && Number(status) >= 400;
	const error = own?.error ?? (isBad ? `it answered ${status}` : null);
	const isPassed = error === null && tests.every(({ passed }) => passed);

	return {
		...turn,
		elapsedMs,
		error,
		method: entry.method,
		outcome: isPassed ? 'passed' : 'failed',
		size,
		status,
		tests,
		url: own?.sent?.url ?? entry.url,
		depends: steps
			.slice(0, -1)
			.filter(({ reused }) => !reused)
			.map(({ name }) => name),
	};
};

const escapeXml = (text: string) =>
	text
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;');

const toJunit = ({ failed, name, results, skipped }: CollectionReport) =>
	[
		'<?xml version="1.0" encoding="UTF-8"?>',
		`<testsuites name="${escapeXml(name)}" tests="${results.length}" failures="${failed}" errors="0" skipped="${skipped}">`,
		...results.map(({ error, file, name: called, outcome }) => {
			const open = `  <testcase classname="${escapeXml(file)}" name="${escapeXml(called)}"`;

			return outcome === 'failed'
				? `${open}><failure message="${escapeXml(error ?? '')}"/></testcase>`
				: `${open}/>`;
		}),
		'</testsuites>',
		'',
	].join('\n');

/** Every request a run makes: each repetition goes over each row. */
const turnsOf = (run: CollectionRun, rows: number) => {
	const files = run.files.map(({ name, text }) => ({
		entries: parseHttpFile(text).requests,
		name,
	}));
	const picks =
		run.requests.length > 0
			? run.requests
			: files.flatMap(({ entries }, file) =>
					entries.map((_entry, index) => ({ file, index })),
				);
	const times = Array.from(
		{ length: Math.max(run.repeat, 1) },
		(_time, at) => at + 1,
	);
	const eachRow =
		rows === 0 ? [0] : Array.from({ length: rows }, (_row, at) => at + 1);

	return times
		.flatMap((iteration) =>
			eachRow.flatMap((row) =>
				picks.flatMap(({ file, index }) => {
					const held = files[file];
					const entry = held?.entries[index];

					return entry
						? [
								{
									entry,
									file,
									turn: {
										file: held.name,
										index,
										iteration,
										name: entry.name,
										row,
									},
								},
							]
						: [];
				}),
			),
		)
		.filter(
			({ turn }) =>
				!run.only ||
				run.only.some(
					(one) =>
						one.file === turn.file &&
						one.index === turn.index &&
						one.iteration === turn.iteration &&
						one.row === turn.row,
				),
		);
};

/**
 * The runner of collections of the browser preview: each request goes through the one of
 * a request alone, at a pace that lets its progress be seen.
 *
 * @param options - what it needs of the preview
 * @param options.environment - the environment in use
 * @param options.run - runs a request
 *
 * @returns the bridge
 */
export const createDemoCollections = ({
	environment,
	run: runOne,
}: {
	run: HttpBridge['run'];
	environment: () => string;
}): CollectionsBridge => {
	const cancelled = new Set<string>();
	/** Runs one of the requests, if it is one that a run sends. */
	const send = async (
		run: CollectionRun,
		{ entry, file, turn }: ReturnType<typeof turnsOf>[number],
		row: Row = {},
	): Promise<{ result: CollectionResult; steps?: HttpStep[] }> => {
		if (isLiveMethod(entry.method))
			return {
				result: {
					...judge(turn, entry, []),
					error: `a run does not send ${entry.method}`,
					outcome: 'skipped',
				},
			};

		const { path = '', text = '' } = run.files[file] ?? {};
		const steps = await runOne({
			id: run.id,
			fresh: false,
			index: turn.index,
			path,
			text: withRow(text, row),
			trusted: true,
		});

		return {
			result: judge(turn, entry, steps),
			...(run.withAnswers ? { steps } : {}),
		};
	};

	return {
		cancel: (id) => {
			cancelled.add(id);

			return Promise.resolve();
		},
		// a try of the preview: a second of it goes by in a blink, and a server that is
		// asked by many at once is slower and fails now and then
		load: async (run, onEvent) => {
			const { id, kind, seconds, users } = run;

			if (users < 1 || users > LOAD_LIMITS.users)
				throw new AppError('load.users', 'too many at once', {
					most: String(LOAD_LIMITS.users),
				});
			if (seconds < 1 || seconds > LOAD_LIMITS.seconds)
				throw new AppError('load.seconds', 'too long', {
					most: String(LOAD_LIMITS.seconds),
				});

			checkTrust(run.files);
			if (turnsOf(run, 0).length === 0)
				throw new AppError(
					'collection.empty',
					'there is nothing to run',
				);

			cancelled.delete(id);
			onEvent({ kind: 'started' });

			const told: LoadSecond[] = [];
			let end: LoadReport['end'] = 'done';

			for (let second = 0; second < seconds; second++) {
				await wait(PACE);

				if (cancelled.has(id)) {
					end = 'cancelled';

					break;
				}

				const asking = usersAt(run, second);
				const one: LoadSecond = {
					done: asking * 4,
					failed: asking >= 15 ? Math.floor(asking / 5) : 0,
					medianMs: 40 + asking * 2,
					p95Ms: 90 + asking * 5,
					second,
					users: asking,
				};

				told.push(one);
				onEvent({
					done: told.reduce((sum, each) => sum + each.done, 0),
					failed: told.reduce((sum, each) => sum + each.failed, 0),
					kind: 'tick',
					second: one,
				});
			}

			cancelled.delete(id);

			const done = told.reduce((sum, each) => sum + each.done, 0);
			const failed = told.reduce((sum, each) => sum + each.failed, 0);
			const times = told.map((each) => each.medianMs);
			const slowest = Math.max(...told.map((each) => each.p95Ms), 0);

			return {
				done,
				elapsedMs: told.length * 1000,
				end,
				failed,
				kind,
				maxMs: slowest + 40,
				meanMs: Math.round(
					times.reduce((sum, each) => sum + each, 0) /
						Math.max(times.length, 1),
				),
				medianMs:
					times.toSorted((a, b) => a - b)[
						Math.floor(times.length / 2)
					] ?? 0,
				minMs: Math.min(...times, 0) || 12,
				p90Ms: Math.round(slowest * 0.9),
				p95Ms: slowest,
				p99Ms: slowest + 20,
				perSecond:
					told.length === 0
						? 0
						: Math.round((done / told.length) * 10) / 10,
				problems: Object.fromEntries(
					failed > 0
						? [
								['http.timeout', 1],
								['status', failed - 1],
							]
						: [],
				),
				seconds,
				secondsTold: told,
				statuses: {
					200: done - failed,
					...(failed > 0 && { 503: failed }),
				},
				users,
			};
		},
		run: async (run, onEvent) => {
			const { id, name, pauseMs, stopOnFailure } = run;

			checkTrust(run.files);

			const rows = readRows(run.data);
			const turns = turnsOf(run, rows.length);
			const started = Date.now();
			const results: CollectionResult[] = [];
			let end: CollectionReport['end'] = 'done';

			if (turns.length === 0) throw new Error('there is nothing to run');

			cancelled.delete(id);
			onEvent({ kind: 'started', total: turns.length });

			for (const [position, each] of turns.entries()) {
				const { turn } = each;

				onEvent({ kind: 'running', position, turn });
				await wait(PACE);

				if (cancelled.has(id)) {
					end = 'cancelled';

					break;
				}

				const went = await send(run, each, rows[turn.row - 1]);

				results.push(went.result);
				onEvent({ kind: 'finished', position, ...went });

				if (stopOnFailure && went.result.outcome === 'failed') {
					end = 'stopped';

					break;
				}
				if (position < turns.length - 1)
					await wait(Math.min(pauseMs, LONGEST));
			}

			const count = (outcome: CollectionResult['outcome']) =>
				results.filter((result) => result.outcome === outcome).length;
			const tests = results.flatMap((result) => result.tests);

			cancelled.delete(id);

			return {
				elapsedMs: Date.now() - started,
				end,
				environment: environment(),
				failed: count('failed'),
				name,
				passed: count('passed'),
				results,
				skipped: count('skipped'),
				startedAt: new Date(started).toISOString(),
				testsFailed: tests.filter(({ passed }) => !passed).length,
				testsPassed: tests.filter(({ passed }) => passed).length,
				total: turns.length,
				version: 1,
			};
		},
		write: (report, format) =>
			Promise.resolve(
				format === 'junit'
					? toJunit(report)
					: `${JSON.stringify(report, null, 2)}\n`,
			),
	};
};
