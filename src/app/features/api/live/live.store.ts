import { errorWords, stepWords } from '../../../ipc/error-words.ts';
import { atom } from 'jotai';
import {
	type HttpStep,
	type LiveEvent,
	type LiveOutgoing,
} from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { trustMark } from '../../viewers/http/http-trust.model.ts';
import { httpTrustAtom } from '../../viewers/http/http.store.ts';
import { workspaceAtom } from '../../workspace/workspace.store.ts';
import { addEvents, EMPTY_LOG, type LiveLog } from './live.model.ts';

/** A connection, from when it is asked for until its tab is closed. */
export interface LiveState extends LiveLog {
	/** The name the core knows it by. */
	id: string;
	/** The tab of the client it is of, or the file when it came of a request. */
	owner: string;
	status: 'closed' | 'open' | 'opening';
	/** Why it could not be opened. */
	problem?: string;
	/** What ran before it, and itself the last. */
	steps?: HttpStep[];
}

/**
 * Where what an answer goes on saying is held.
 *
 * @param runId - the run it is the answer of
 *
 * @returns its key among the connections
 */
export const streamOf = (runId = '') => `stream:${runId}`;

const heldAtom = atom<Readonly<Partial<Record<string, LiveState>>>>({});

/** Every connection, by the tab it is in, or by the run that opened it. */
export const livesAtom = atom((get) => get(heldAtom));

/** Adds what a connection says to what is held of it, if it is still that one. */
export const hearLiveAtom = atom(
	null,
	(
		get,
		set,
		{
			events,
			id,
			key,
		}: { events: readonly LiveEvent[]; id: string; key: string },
	) => {
		const held = get(heldAtom)[key];

		if (held?.id !== id) return;

		const next = addEvents(held, events, Date.now());

		set(heldAtom, {
			...get(heldAtom),
			[key]: {
				...held,
				...next,
				status: next.end
					? 'closed'
					: next.openedAt === undefined
						? held.status
						: 'open',
			},
		});
	},
);

/** Starts holding what a connection says. */
export const holdLiveAtom = atom(
	null,
	(
		get,
		set,
		{ id, key, owner }: { id: string; key: string; owner: string },
	) =>
		set(heldAtom, {
			...get(heldAtom),
			[key]: { ...EMPTY_LOG, id, owner, status: 'opening' },
		}),
);

const reason = errorWords;

/** Opens the connection of a request, in the place of the one its tab had. */
export const openLiveAtom = atom(
	null,
	async (
		get,
		set,
		{
			fresh = false,
			index,
			path,
			tabId,
			text,
		}: {
			index: number;
			path: string;
			tabId: string;
			text: string;
			fresh?: boolean;
		},
	) => {
		const before = get(heldAtom)[tabId];
		const id = crypto.randomUUID();
		const mark = trustMark(text);

		if (before && before.status !== 'closed')
			void ipc()
				.live.close(before.id)
				.catch(() => undefined);

		set(holdLiveAtom, { id, key: tabId, owner: tabId });

		const fail = (problem: string, steps?: HttpStep[]) => {
			const held = get(heldAtom)[tabId];

			if (held?.id === id && held.status !== 'closed')
				set(heldAtom, {
					...get(heldAtom),
					[tabId]: { ...held, problem, status: 'closed', steps },
				});
		};

		try {
			const { isOpen, steps } = await ipc().live.open(
				{
					fresh,
					id,
					index,
					pane: tabId,
					path,
					text,
					trusted: mark !== null && get(httpTrustAtom)[path] === mark,
				},
				(events) => set(hearLiveAtom, { events, id, key: tabId }),
			);

			if (!isOpen) {
				const last = steps.at(-1);

				return fail((last && stepWords(last)) ?? '', steps);
			}

			const held = get(heldAtom)[tabId];

			// its tab was closed while it opened, or it was given up on
			if (held?.id !== id || (held.status === 'closed' && !held.openedAt))
				return void ipc()
					.live.close(id)
					.catch(() => undefined);

			set(heldAtom, {
				...get(heldAtom),
				[tabId]: {
					...held,
					status: held.end ? 'closed' : 'open',
					steps,
				},
			});
		} catch (error) {
			fail(reason(error));
		}
	},
);

/** Closes a connection, or stops opening it. What was said stays. */
export const closeLiveAtom = atom(null, async (get, set, key: string) => {
	const held = get(heldAtom)[key];

	if (!held || held.status === 'closed') return;
	// one that never opened says nothing when it is given up on
	if (held.status === 'opening')
		set(heldAtom, {
			...get(heldAtom),
			[key]: {
				...held,
				end: { by: 'you', code: '', details: [], text: '' },
				status: 'closed',
			},
		});

	await ipc().live.close(held.id);
});

/**
 * Closes a connection and forgets what it said: the stream of an answer another one
 * took the place of, which nothing shows any more.
 */
export const forgetLiveAtom = atom(null, (get, set, key: string) => {
	const { [key]: held, ...others } = get(heldAtom);

	if (!held) return;

	set(heldAtom, others);

	if (held.status !== 'closed')
		void ipc()
			.live.close(held.id)
			.catch(() => undefined);
});

/** Sends something over a connection; it fails with why it could not be sent. */
export const sendLiveAtom = atom(
	null,
	async (
		get,
		_set,
		{ key, message }: { key: string; message: LiveOutgoing },
	) => {
		const held = get(heldAtom)[key];

		if (held) await ipc().live.send(held.id, message);
	},
);

/** Forgets what was said, and goes on hearing. */
export const clearLiveAtom = atom(null, (get, set, key: string) => {
	const held = get(heldAtom)[key];

	if (held)
		set(heldAtom, {
			...get(heldAtom),
			[key]: {
				...held,
				bytes: 0,
				dropped: 0,
				messages: [],
				received: 0,
				sent: 0,
			},
		});
});

/** The tabs of the client that are open in this window, and their files. */
export const clientTabsAtom = atom((get) =>
	get(workspaceAtom)
		.tabs.flatMap(({ panes }) => panes)
		.flatMap(({ api }) =>
			(api?.tabs ?? []).flatMap(({ id, path }) => [id, path]),
		)
		.join('\n'),
);

/**
 * What is being written to send, by the tab it is written in: a connection that is cut
 * takes the field away, and the one opened after it finds what was written.
 */
export const liveDraftsAtom = atom<Readonly<Partial<Record<string, string>>>>(
	{},
);

/** Closes the connections of the tabs that are gone. */
export const tidyLivesAtom = atom(null, (get, set) => {
	const open = new Set(get(clientTabsAtom).split('\n'));
	const drafts = get(liveDraftsAtom);

	// what was being written in a tab goes with it
	if (Object.keys(drafts).some((key) => !open.has(key)))
		set(
			liveDraftsAtom,
			Object.fromEntries(
				Object.entries(drafts).filter(([key]) => open.has(key)),
			),
		);

	const held = get(heldAtom);
	const gone = Object.keys(held).filter(
		(key) => !open.has(held[key]?.owner ?? ''),
	);

	if (gone.length === 0) return;

	for (const key of gone)
		void ipc()
			.live.close(held[key]?.id ?? key)
			.catch(() => undefined);

	set(
		heldAtom,
		Object.fromEntries(
			Object.entries(held).filter(([key]) => !gone.includes(key)),
		),
	);
});
