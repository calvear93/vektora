import { atom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { type HttpStep } from '../../../ipc/ipc.model.ts';

/** A request that was sent, as the history keeps it: never its bodies nor its headers. */
export interface PastRequest {
	id: string;
	/** When it was sent, in milliseconds. */
	at: number;
	method: string;
	/** How long it took, in milliseconds; nothing when it got no answer. */
	ms: number | null;
	name: string;
	path: string;
	/** Nothing when it got no answer. */
	status: number | null;
	/** Its address, with the secrets taken out by the core. */
	url: string;
}

/** How many are kept. */
export const PAST_SIZE = 500;

const isPast = (value: unknown): value is PastRequest => {
	const past = value as Partial<PastRequest> | null;

	return (
		typeof past === 'object' &&
		past !== null &&
		typeof past.id === 'string' &&
		typeof past.at === 'number' &&
		typeof past.method === 'string' &&
		typeof past.name === 'string' &&
		typeof past.path === 'string' &&
		typeof past.url === 'string'
	);
};

/**
 * Reads what was kept, trusting nothing of it.
 *
 * @param value - what was kept
 *
 * @returns the requests, the newest first
 */
export const readPast = (value: unknown): PastRequest[] =>
	(Array.isArray(value) ? value : []).filter(isPast).slice(0, PAST_SIZE);

const keptAtom = atomWithStorage<unknown>('vektora.api-past', [], undefined, {
	getOnInit: true,
});

/** The requests that were sent, the newest first; also those of other days. */
export const pastRequestsAtom = atom(
	(get) => readPast(get(keptAtom)),
	(_get, set, past: readonly PastRequest[]) =>
		set(keptAtom, past.slice(0, PAST_SIZE)),
);

/** Keeps that a request was sent: what it asked and how it went. */
export const rememberRequestAtom = atom(
	null,
	(
		get,
		set,
		sent: {
			id: string;
			method: string;
			name: string;
			path: string;
			steps: readonly HttpStep[];
			url: string;
		},
	) => {
		const { id, method, name, path, steps, url } = sent;
		const last = steps.at(-1);

		set(pastRequestsAtom, [
			{
				id,
				at: Date.now(),
				method: last?.sent?.method ?? method,
				ms: last?.response?.elapsedMs ?? null,
				name,
				path,
				status: last?.response?.status ?? null,
				// before it was sent it may name a secret, never have it
				url: last?.sent?.url ?? url,
			},
			...get(pastRequestsAtom),
		]);
	},
);

/** The requests of a day. */
export interface PastDay {
	/** Its midnight, in milliseconds. */
	day: number;
	requests: PastRequest[];
}

/**
 * The requests by the day they were sent.
 *
 * @param past - the requests, the newest first
 *
 * @returns the days, the newest first
 */
export const byDay = (past: readonly PastRequest[]): PastDay[] => {
	const days: PastDay[] = [];

	for (const request of past) {
		const day = new Date(request.at).setHours(0, 0, 0, 0);
		const last = days.at(-1);

		if (last?.day === day) last.requests.push(request);
		else days.push({ day, requests: [request] });
	}

	return days;
};
