import { atom } from 'jotai';
import { type FolderStart } from '../../ipc/ipc.model.ts';
import { configAtom, updateConfigAtom } from '../../store/config.store.ts';
import { keepStart } from '../workspace/folder-start.model.ts';

/** The parts of the window. */
export type TabConfigPart = 'claude' | 'look' | 'open' | 'shortcuts';

/** What the window is open for: a tab, or a harness with no tab at hand. */
export interface TabConfigTarget {
	harnessId?: string;
	/** The pane it was asked from; the one that names its tab otherwise. */
	paneId?: string;
	/** The part it opens on. */
	part?: TabConfigPart;
	tabId?: string;
}

/** What the window of a tab or a harness is open for; nothing while it is closed. */
export const tabConfigAtom = atom<TabConfigTarget | null>(null);

/** What a session can be asked to run with. */
export interface SessionPick {
	effort?: string;
	mode?: string;
	model?: string;
}

/** What the person chose for each session, by its agent: it is of that one alone. */
export const sessionPicksAtom = atom<Readonly<Record<string, SessionPick>>>({});

/** Notes what was chosen for a session. */
export const pickSessionAtom = atom(
	null,
	(get, set, { id, pick }: { id: string; pick: SessionPick }) => {
		const all = get(sessionPicksAtom);

		set(sessionPicksAtom, { ...all, [id]: { ...all[id], ...pick } });
	},
);

/** What each session is to be told once it is free, by its agent: its bar does. */
export const sessionQueueAtom = atom<Readonly<Record<string, SessionPick>>>(
	{},
);

/** Leaves something to tell a session, or nothing any more. */
export const queueSessionAtom = atom(
	null,
	(
		get,
		set,
		{ id, pick }: { id: string; pick: SessionPick | undefined },
	) => {
		const { [id]: waiting, ...others } = get(sessionQueueAtom);

		set(
			sessionQueueAtom,
			pick ? { ...others, [id]: { ...waiting, ...pick } } : others,
		);
	},
);

/** Whether what is changed of a tab is kept by itself for its folder. */
export const keepsTabAtom = atom(
	(get) => get(configAtom)?.window.keepTabLook === true,
);

/** Keeps what is opened in a folder starts with. */
export const keepStartAtom = atom(
	null,
	(
		_get,
		set,
		{ change, path }: { change: Partial<FolderStart>; path: string },
	) =>
		set(updateConfigAtom, (config) => ({
			...config,
			agents: {
				...config.agents,
				starts: keepStart(config.agents.starts, path, change),
			},
		})),
);
