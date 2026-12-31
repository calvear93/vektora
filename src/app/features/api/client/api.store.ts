import { errorWords } from '../../../ipc/error-words.ts';
import { toast } from '#libs/ui-core';
import { atom } from 'jotai';
import { ipc } from '../../../ipc/ipc.ts';
import { readHttpFile } from '../../viewers/http/http.model.ts';
import {
	carryTrustAtom,
	httpViewOf,
	httpViewsAtom,
	keepHttpViewsAtom,
	type Section,
} from '../../viewers/http/http.store.ts';
import { draftPath, isDraft, type Pane } from '../../workspace/tabs.model.ts';
import {
	openRequestsAtom,
	updatePaneAtom,
	workspaceAtom,
} from '../../workspace/workspace.store.ts';
import {
	type ApiFile,
	apiFilesAtom,
	isChanged,
	paneChange,
} from './api-files.store.ts';
import {
	type ApiOpen,
	closeTabs,
	followChange,
	isSameOpen,
	NOTHING_OPEN,
} from './api-tabs.model.ts';
import { forgetRunsAtom } from '../run/runs.store.ts';
import { type Places } from './request-move.model.ts';

/** What is on show of a request and of its answer. */
export interface ApiLook {
	/** The part of the answer. */
	part: 'body' | 'cookies' | 'headers' | 'steps' | 'tests' | 'timing';
	/** The part of the request; the first one of what it speaks until it is chosen. */
	section?: Section;
}

const START: ApiLook = { part: 'body' };

const looksAtom = atom<Readonly<Partial<Record<string, ApiLook>>>>({});

/** What is on show of each request, by its tab in the client. */
export const apiLooksAtom = atom(
	(get) => {
		const looks = get(looksAtom);

		return (tabId: string) => looks[tabId] ?? START;
	},
	(_get, set, { tabId, ...change }: Partial<ApiLook> & { tabId: string }) =>
		set(looksAtom, (looks) => ({
			...looks,
			[tabId]: { ...(looks[tabId] ?? START), ...change },
		})),
);

const clientsOf = (panes: readonly Pane[]) =>
	panes.filter(({ kind }) => kind === 'http');

/** Every pane with the client in it. */
const clientsAtom = atom((get) =>
	clientsOf(get(workspaceAtom).tabs.flatMap(({ panes }) => panes)),
);

/** Changes what is open in a pane of the client. */
export const changeOpenAtom = atom(
	null,
	(
		get,
		set,
		{
			change,
			paneId,
		}: { change: (open: ApiOpen) => ApiOpen; paneId: string },
	) => {
		const pane = get(clientsAtom).find(({ id }) => id === paneId);

		if (!pane) return;

		const next = change(pane.api ?? NOTHING_OPEN);
		const told = paneChange(
			pane,
			// what says the same is the one there was: a key in a request tells of
			// its file, and what is open is as it was
			isSameOpen(pane.api, next) && pane.api ? pane.api : next,
			get(apiFilesAtom),
		);

		set(updatePaneAtom, {
			change: {
				...told,
				document:
					told.document?.path === pane.document?.path &&
					told.document?.isPreview === pane.document?.isPreview
						? pane.document
						: told.document,
			},
			paneId,
		});
	},
);

/** Tells the panes of the client what became of the files they show. */
const retellAtom = atom(
	null,
	(_get, set, change: (open: ApiOpen) => ApiOpen = (open) => open) => {
		for (const { id } of _get(clientsAtom))
			set(changeOpenAtom, { change, paneId: id });
	},
);

/** Forgets the files nothing is open of any more. */
const tidyFilesAtom = atom(null, (get, set) => {
	const used = new Set(
		get(clientsAtom).flatMap(({ api }) =>
			(api?.tabs ?? []).map(({ path }) => path),
		),
	);

	set(
		apiFilesAtom,
		Object.fromEntries(
			Object.entries(get(apiFilesAtom)).filter(([path]) =>
				used.has(path),
			),
		),
	);
	// nor the answers of their requests, which nothing shows
	set(keepHttpViewsAtom, used);
});

/** Closes what is open in the client: what was not saved of it is thrown away. */
export const closeApiTabsAtom = atom(
	null,
	(
		_get,
		set,
		{ ids, paneId }: { ids: readonly string[]; paneId: string },
	) => {
		set(forgetRunsAtom, ids);
		set(changeOpenAtom, {
			change: (open) => closeTabs(open, new Set(ids)),
			paneId,
		});
		set(tidyFilesAtom);
		set(retellAtom);
	},
);

/**
 * Changes the text of a file of requests: each request that is open goes on being the
 * same, wherever it is now.
 */
export const changeApiFileAtom = atom(
	null,
	(
		get,
		set,
		{
			path,
			places,
			text,
		}: {
			path: string;
			text: string;
			/** Where each request is now, when they changed places. */
			places?: Places;
		},
	) => {
		const held = get(apiFilesAtom)[path];

		if (held?.status !== 'ready' || held.isTruncated) return;
		if (held.text === text) return;

		const { requests } = readHttpFile(text);

		set(carryTrustAtom, { after: text, before: held.text, path });
		set(apiFilesAtom, {
			...get(apiFilesAtom),
			[path]: { ...held, text },
		});

		if (places) {
			const { answers } = httpViewOf(get(httpViewsAtom), path);

			// each answer goes with its request
			set(httpViewsAtom, {
				paneId: path,
				answers: Object.fromEntries(
					Object.entries(answers).flatMap(([key, answer]) => {
						const place = places(Number(key));

						return place === null ? [] : [[place, answer]];
					}),
				),
			});
		}

		set(retellAtom, (open) => {
			const next = followChange(open, path, requests, places);

			return {
				...next,
				// what is being changed is not a look any more
				tabs: next.tabs.map((tab) =>
					tab.path === path && tab.isPreview
						? { ...tab, isPreview: undefined }
						: tab,
				),
			};
		});
	},
);

const reason = errorWords;

/**
 * Writes what the person has of a file of requests. It gives whether the file has it:
 * `false` when it could not be written, which is told.
 */
export const saveApiFileAtom = atom(null, async (get, set, path: string) => {
	const held = get(apiFilesAtom)[path];

	// nothing to write is no failure; a file that is cut short is never written over
	if (!held || !isChanged(held) || isDraft(path)) return true;
	if (held.isTruncated) return false;

	const { text } = held;

	try {
		await ipc().files.write(path, text);
	} catch (error) {
		toast(reason(error), { tone: 'danger' });

		return false;
	}

	const now = get(apiFilesAtom)[path];

	if (!now) return true;

	// what was typed while it was being written is still to save
	set(apiFilesAtom, {
		...get(apiFilesAtom),
		[path]: { ...now, saved: text },
	});
	set(retellAtom);

	return true;
});

/** Gives another path to a file that is open: what was a draft, or was renamed. */
const movedFiles = (
	files: Readonly<Partial<Record<string, ApiFile>>>,
	from: string,
	to: string,
	file: ApiFile,
) => ({
	...Object.fromEntries(
		Object.entries(files).filter(([path]) => path !== from),
	),
	[to]: file,
});

/**
 * Writes a draft to a file of its own, and goes on with that file. One that is already
 * there is left alone: the person picks another name.
 */
export const saveApiDraftAtom = atom(
	null,
	async (get, set, { from, to }: { from: string; to: string }) => {
		const held = get(apiFilesAtom)[from];

		if (!held) return;

		const { text } = held;

		try {
			await ipc().files.create(to, false);
			await ipc().files.write(to, text);
		} catch (error) {
			return void toast(reason(error), { tone: 'danger' });
		}

		const now = get(apiFilesAtom)[from];

		if (!now) return;

		const { answers } = httpViewOf(get(httpViewsAtom), from);

		set(
			apiFilesAtom,
			movedFiles(get(apiFilesAtom), from, to, { ...now, saved: text }),
		);
		set(httpViewsAtom, { answers, paneId: to });
		set(retellAtom, (open) => ({
			...open,
			tabs: open.tabs.map((tab) =>
				tab.path === from ? { ...tab, path: to } : tab,
			),
		}));
	},
);

/** Opens a draft of a file of requests: something to try before it is a file. */
export const newApiDraftAtom = atom(
	null,
	(get, set, { name, text }: { name: string; text: string }) => {
		const taken = new Set(Object.keys(get(apiFilesAtom)));
		let count = 1;
		let path = draftPath(get(workspaceAtom), name, 'http');

		while (taken.has(path)) {
			count += 1;
			path = path.replace(/-\d+\.http$/u, `-${count}.http`);
		}

		set(apiFilesAtom, {
			...get(apiFilesAtom),
			// closing it untouched throws nothing away
			[path]: { saved: text, status: 'ready', text },
		});

		return set(openRequestsAtom, { path });
	},
);
