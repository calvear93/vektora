import { errorWords } from '../../../ipc/error-words.ts';
import { atom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import {
	type HttpSession,
	type HttpStep,
	type LiveEvent,
} from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { configAtom } from '../../../store/config.store.ts';
import { rememberRequestAtom } from '../../api/client/past.store.ts';
import { loadSecretsAtom } from '../../secrets/secrets.store.ts';
import { parseHttpFile } from './http.model.ts';
import { carryTrust, type Trusted, trustMark } from './http-trust.model.ts';

/** The parts of a request, one at a time on show. */
export const SECTIONS = [
	// the ones of a connection that stays open
	'messages',
	'service',
	// only for the ones that have some
	'examples',
	'params',
	'headers',
	'auth',
	'body',
	'before',
	'after',
	'options',
] as const;

export type Section = (typeof SECTIONS)[number];

/** A request that was sent, or is being sent. */
export interface HttpAnswer {
	/** The name it is cancelled by. */
	id: string;
	isRunning: boolean;
	error?: string;
	/** Whether the person stopped the run after it: what it shows is from before. */
	isStopped?: boolean;
	steps?: HttpStep[];
}

/** What a pane shows of its file. It outlives a change of tab. */
export interface HttpViewState {
	/** The last answer of each request, by its place in the file. */
	answers: Readonly<Partial<Record<number, HttpAnswer>>>;
	section: Section;
	selected: number;
}

const START: HttpViewState = { answers: {}, section: 'params', selected: 0 };

const viewsAtom = atom<Readonly<Partial<Record<string, HttpViewState>>>>({});

/** What each pane shows of its `.http` file. */
export const httpViewsAtom = atom(
	(get) => get(viewsAtom),
	(
		_get,
		set,
		{ paneId, ...change }: Partial<HttpViewState> & { paneId: string },
	) =>
		set(viewsAtom, (views) => ({
			...views,
			[paneId]: { ...(views[paneId] ?? START), ...change },
		})),
);

/** Forgets what is shown of the files that are not among the ones given: their answers go. */
export const keepHttpViewsAtom = atom(
	null,
	(get, set, kept: ReadonlySet<string>) => {
		const views = get(viewsAtom);

		if (Object.keys(views).every((paneId) => kept.has(paneId))) return;

		set(
			viewsAtom,
			Object.fromEntries(
				Object.entries(views).filter(([paneId]) => kept.has(paneId)),
			),
		);
	},
);

/**
 * What a pane shows, or what it starts with.
 *
 * @param views - what each pane shows
 * @param paneId - the pane
 *
 * @returns what it shows
 */
export const httpViewOf = (
	views: Readonly<Partial<Record<string, HttpViewState>>>,
	paneId: string,
) => views[paneId] ?? START;

/** The files whose scripts may run, with what they said when it was said so. */
export const httpTrustAtom = atomWithStorage<Trusted>(
	'vektora.http-trust',
	{},
	undefined,
	{ getOnInit: true },
);

/** Trusts what a file says now. */
export const trustFileAtom = atom(
	null,
	(get, set, { path, text }: { path: string; text: string }) => {
		const mark = trustMark(text);

		if (mark) set(httpTrustAtom, { ...get(httpTrustAtom), [path]: mark });
	},
);

/** Told of each change the person makes to a file. */
export const carryTrustAtom = atom(
	null,
	(
		get,
		set,
		{
			after,
			before,
			path,
		}: { after: string; before: string; path: string },
	) => {
		const trusted = get(httpTrustAtom);
		const next = carryTrust(trusted, path, before, after);

		if (next !== trusted) set(httpTrustAtom, next);
	},
);

/** A request that was sent, for the list of the last ones. */
export interface HttpPast {
	id: string;
	at: number;
	name: string;
	path: string;
	steps: HttpStep[];
}

const HISTORY = 50;

/** The last requests, the newest first. It lasts as long as the window. */
export const httpHistoryAtom = atom<HttpPast[]>([]);

const NOTHING: HttpSession = { secrets: [], variables: {} };

/** What the runs of the environment in use left. */
export const httpSessionAtom = atom<HttpSession>(NOTHING);

export const loadHttpSessionAtom = atom(null, async (get, set) => {
	const environment = get(configAtom)?.http.activeEnvironment ?? '';
	const session = await ipc()
		.http.session(environment)
		.catch(() => NOTHING);

	// the person may have gone to another environment meanwhile
	if ((get(configAtom)?.http.activeEnvironment ?? '') === environment)
		set(httpSessionAtom, session);
});

/** Forgets what the runs of the environment in use left. */
export const forgetHttpSessionAtom = atom(null, async (get, set) => {
	await ipc().http.forgetSession(
		get(configAtom)?.http.activeEnvironment ?? '',
	);
	await set(loadHttpSessionAtom);
});

const reason = errorWords;

/** The runs the person stopped: they end as stopped, not as failed. */
const stopped = new Set<string>();

/** Stops a request that is being sent. Its answer from before stays. */
export const stopRequestAtom = atom(null, (_get, _set, id: string) => {
	stopped.add(id);

	return ipc().http.cancel(id);
});

/**
 * Where the answer of a run is: its request may have changed places in its file, and
 * its file may have another name, since it was sent.
 *
 * @param views - what each pane shows
 * @param id - the run
 *
 * @returns its pane and its place; nothing when it is gone, or another run took it
 */
export const placeOfRun = (
	views: Readonly<Partial<Record<string, HttpViewState>>>,
	id: string,
) => {
	for (const [paneId, view] of Object.entries(views))
		for (const [index, answer] of Object.entries(view?.answers ?? {}))
			if (answer?.id === id) return { paneId, index: Number(index) };

	return undefined;
};

/** Sends a request of a file, with what it depends on. */
export const runRequestAtom = atom(
	null,
	async (
		get,
		set,
		{
			paneId,
			fresh = false,
			index,
			name,
			onLive,
			path,
			text,
		}: {
			paneId: string;
			index: number;
			name: string;
			path: string;
			text: string;
			fresh?: boolean;
			/** Hears what an answer that is a stream goes on saying, by the run it is of. */
			onLive?: (id: string, events: LiveEvent[]) => void;
		},
	) => {
		const id = crypto.randomUUID();
		const entry = parseHttpFile(text).requests[index];
		const before = httpViewOf(get(viewsAtom), paneId).answers[index];
		// another run of it, or its request being taken away, makes this one old: it
		// is put where its request is by then, and nowhere when it is not its any more
		const put = (
			answer: HttpAnswer,
			at = placeOfRun(get(viewsAtom), id),
		) => {
			if (!at) return;

			const { answers } = httpViewOf(get(viewsAtom), at.paneId);

			set(httpViewsAtom, {
				paneId: at.paneId,
				answers: { ...answers, [at.index]: answer },
			});
		};

		put(
			{
				...before,
				id,
				error: undefined,
				isRunning: true,
				isStopped: undefined,
			},
			{ paneId, index },
		);

		const mark = trustMark(text);

		try {
			const steps = await ipc().http.run(
				{
					id,
					fresh,
					index,
					path,
					text,
					// one that seems only to ask is not said to be trusted: the core
					// reads it by itself, and refuses it when it does more
					trusted: mark !== null && get(httpTrustAtom)[path] === mark,
				},
				onLive && ((events) => onLive(id, events)),
			);

			put({ id, isRunning: false, steps });

			set(httpHistoryAtom, (past) =>
				[{ id, at: Date.now(), name, path, steps }, ...past].slice(
					0,
					HISTORY,
				),
			);
			set(rememberRequestAtom, {
				id,
				method: entry?.method ?? 'GET',
				name,
				path,
				steps,
				url: entry?.url ?? '',
			});
		} catch (error) {
			// stopped by the person: nothing failed, and what it answered before is
			// still what there is to see
			if (stopped.has(id))
				put({
					id,
					isRunning: false,
					isStopped: true,
					steps: before?.steps,
				});
			else put({ id, error: reason(error), isRunning: false });
		} finally {
			stopped.delete(id);
		}

		await set(loadHttpSessionAtom);
	},
);

/** What the client needs to know before a request is written. */
export const prepareHttpAtom = atom(null, async (_get, set) => {
	await Promise.all([set(loadSecretsAtom), set(loadHttpSessionAtom)]);
});
