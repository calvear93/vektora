import { errorWords } from '../../../ipc/error-words.ts';
import { toast } from '#libs/ui-core';
import { atom } from 'jotai';
import {
	type CollectionEvent,
	type CollectionReport,
	type CollectionResult,
	type CollectionTurn,
	type HttpStep,
	type LoadReport,
	type LoadSecond,
} from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { noteRun } from './running.registry.ts';
import { joinPath, nameOf, parentOf } from '../../files/files.model.ts';
import { isTrusted } from '../../viewers/http/http-trust.model.ts';
import {
	httpTrustAtom,
	prepareHttpAtom,
} from '../../viewers/http/http.store.ts';
import { viewOf } from '../../viewers/language.model.ts';
import { apiFilesAtom } from '../client/api-files.store.ts';
import {
	mergeReports,
	type PlannedRequest,
	planOf,
	runFile,
	type RunFile,
} from './run.model.ts';
import { LOAD_DEFAULTS, type LoadSettings } from './load.model.ts';

/** How many answers of a run are held: the ones past them say only how they went. */
const ANSWERS = 200;

/** How often what comes of a run is drawn. */
const PACE = 100;

/** What a run is, how it goes and what came of it. */
export interface RunState {
	/** What fills the variables, a row at a time. */
	data?: { name: string; text: string };
	files: RunFile[];
	isStopping: boolean;
	/** How the server is tried, when it is. */
	load: LoadSettings;
	/** How the seconds of a try went, as they come. */
	loadSeconds: LoadSecond[];
	/** Whether the requests are run once, or the server is tried with them. */
	mode: 'load' | 'run';
	pauseMs: number;
	plan: PlannedRequest[];
	repeat: number;
	/** How each request went, in the order they finished. */
	results: CollectionResult[];
	stopOnFailure: boolean;
	/** The answers, by the place of their result. */
	answers: Readonly<Partial<Record<number, HttpStep[]>>>;
	/** Why nothing could be run. */
	problem?: string;
	/** How the last try went. */
	loadReport?: LoadReport;
	report?: CollectionReport;
	/** The name the run that is going is cancelled by. */
	runId?: string;
	/** The request that is on its way. */
	running?: CollectionTurn;
	status: 'loading' | 'ready';
	total: number;
}

const START: RunState = {
	answers: {},
	files: [],
	isStopping: false,
	load: LOAD_DEFAULTS.smoke,
	loadSeconds: [],
	mode: 'run',
	pauseMs: 0,
	plan: [],
	repeat: 1,
	results: [],
	status: 'loading',
	stopOnFailure: false,
	total: 0,
};

const heldAtom = atom<Readonly<Partial<Record<string, RunState>>>>({});

/** Every run, by the tab it is in. */
export const runsAtom = atom((get) => {
	const held = get(heldAtom);

	return (tabId: string) => held[tabId] ?? START;
});

/** Changes something of a run. */
export const changeRunAtom = atom(
	null,
	(get, set, { tabId, ...change }: Partial<RunState> & { tabId: string }) => {
		// who closes its pane is asked first, and stops it
		if ('runId' in change) noteRun(tabId, change.runId);

		set(heldAtom, {
			...get(heldAtom),
			[tabId]: { ...get(runsAtom)(tabId), ...change },
		});
	},
);

const reason = errorWords;

const isFile = (path: string) => viewOf(path) === 'http';

/** The folder a run is of: the one it was asked for, or the one its file is in. */
export const rootOf = (path: string) => (isFile(path) ? parentOf(path) : path);

/** Reads the files of a run: what is being written in the client, as it is now. */
export const loadRunAtom = atom(
	null,
	async (get, set, { path, tabId }: { path: string; tabId: string }) => {
		if (get(runsAtom)(tabId).runId) return;

		const root = rootOf(path);

		try {
			const names = isFile(path)
				? [nameOf(path)]
				: (await ipc().files.walk(root))
						.filter(isFile)
						.toSorted((a, b) => a.localeCompare(b));
			const files = await Promise.all(
				names.map(async (name) => {
					const whole = joinPath(root, name);
					const open = get(apiFilesAtom)[whole];

					return runFile(
						name,
						whole,
						open?.status === 'ready'
							? open.text
							: (await ipc().files.read(whole)).text,
					);
				}),
			);

			set(changeRunAtom, {
				files,
				plan: planOf(files, get(runsAtom)(tabId).plan),
				status: 'ready',
				tabId,
			});
		} catch (error) {
			set(changeRunAtom, {
				problem: reason(error),
				status: 'ready',
				tabId,
			});
		}
	},
);

/** The files of a run that do more than ask, and nobody said they may. */
export const untrustedAtom = atom((get) => {
	const trust = get(httpTrustAtom);

	return ({ files, plan }: RunState) =>
		files.filter(
			({ name, path, text }) =>
				plan.some(({ file, isOn }) => isOn && file === name) &&
				!isTrusted(trust, path, text),
		);
});

/** Runs what was chosen, or only what failed. */
export const startRunAtom = atom(
	null,
	async (
		get,
		set,
		{
			isAgain = false,
			path,
			tabId,
		}: { path: string; tabId: string; isAgain?: boolean },
	) => {
		const run = get(runsAtom)(tabId);
		const { report: before } = run;
		const only = isAgain
			? before?.results.filter(({ outcome }) => outcome === 'failed')
			: undefined;

		if (run.runId || (isAgain && !only?.length)) return;

		const id = crypto.randomUUID();
		const trust = get(httpTrustAtom);
		const requests = run.plan
			.filter(({ isOn }) => isOn)
			.map(({ file, index }) => ({
				file: run.files.findIndex(({ name }) => name === file),
				index,
			}));
		const results: CollectionResult[] = [];
		const answers: Partial<Record<number, HttpStep[]>> = {};
		let running: CollectionTurn | undefined;
		let total = 0;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const isCurrent = () => get(runsAtom)(tabId).runId === id;
		// many finish between two frames: they are drawn together
		const draw = () => {
			timer = undefined;
			if (isCurrent())
				set(changeRunAtom, {
					answers: { ...answers },
					results: [...results],
					running,
					tabId,
					total,
				});
		};
		const hear = (event: CollectionEvent) => {
			if (event.kind === 'started') total = event.total;
			if (event.kind === 'running') running = event.turn;
			if (event.kind === 'finished') {
				if (event.steps && results.length < ANSWERS)
					answers[results.length] = event.steps;
				results.push(event.result);
			}
			timer ??= setTimeout(draw, PACE);
		};

		set(changeRunAtom, {
			answers: {},
			isStopping: false,
			problem: undefined,
			report: undefined,
			results: [],
			runId: id,
			running: undefined,
			tabId,
			total: 0,
		});

		try {
			const report = await ipc().collections.run(
				{
					data: run.data,
					files: run.files.map(({ name, path: whole, text }) => ({
						name,
						path: whole,
						text,
						trusted: isTrusted(trust, whole, text),
					})),
					id,
					name: nameOf(path),
					only: only?.map(
						({ file, index, iteration, name, row }) => ({
							file,
							index,
							iteration,
							name,
							row,
						}),
					),
					pauseMs: run.pauseMs,
					repeat: run.repeat,
					requests,
					root: rootOf(path),
					stopOnFailure: run.stopOnFailure,
					withAnswers: true,
				},
				hear,
			);

			clearTimeout(timer);
			if (!isCurrent()) return;

			const whole =
				before && only ? mergeReports(before, report) : report;

			set(changeRunAtom, {
				// each answer goes where its result is
				answers: Object.fromEntries(
					whole.results.flatMap((result, position) => {
						const at = report.results.indexOf(result);
						const steps =
							at === -1 ? run.answers[position] : answers[at];

						return steps ? [[position, steps]] : [];
					}),
				),
				report: whole,
				results: whole.results,
				runId: undefined,
				running: undefined,
				tabId,
				total: whole.total,
			});
		} catch (error) {
			clearTimeout(timer);
			if (isCurrent())
				set(changeRunAtom, {
					problem: reason(error),
					report: before,
					results: before?.results ?? [],
					runId: undefined,
					running: undefined,
					tabId,
				});
		}

		// what the requests left for this session is told where the values are
		void set(prepareHttpAtom);
	},
);

/** Stops a run: what was done until then stays. */
export const stopRunAtom = atom(null, (get, set, tabId: string) => {
	const { runId } = get(runsAtom)(tabId);

	if (!runId) return;

	set(changeRunAtom, { isStopping: true, tabId });
	void ipc()
		.collections.cancel(runId)
		.catch((error: unknown) => toast(reason(error), { tone: 'danger' }));
});

/** Forgets the runs of the tabs that were closed, and stops the ones that go on. */
export const forgetRunsAtom = atom(
	null,
	(get, set, tabIds: readonly string[]) => {
		for (const tabId of tabIds) {
			set(stopRunAtom, tabId);
			noteRun(tabId, undefined);
		}

		set(
			heldAtom,
			Object.fromEntries(
				Object.entries(get(heldAtom)).filter(
					([tabId]) => !tabIds.includes(tabId),
				),
			),
		);
	},
);
