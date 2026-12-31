import { atom, type Setter } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import {
	addNotice,
	followTabs,
	isPending,
	type Notice,
	readNotices,
	seeNotices,
	settleNotices,
} from './notifications.model.ts';

const KEY = 'vektora.notices';

const keptAtom = atomWithStorage<unknown>(KEY, []);

/**
 * What happened while the person looked elsewhere, the newest first: what waits to be
 * seen, and what was. The windows of the app share it, and it is remembered.
 */
export const noticesAtom = atom((get) => readNotices(get(keptAtom)));

/** The notices that were not seen yet. */
export const pendingNoticesAtom = atom((get) =>
	get(noticesAtom).filter(isPending),
);

/** Whether the panel of the notices is open. */
export const noticesOpenAtom = atom(false);

/** What is kept now: another window may have written since this one last read. */
const keptNow = () => {
	try {
		return readNotices(JSON.parse(localStorage.getItem(KEY) ?? '[]'));
	} catch {
		return [];
	}
};

/** Changes the notices from what is kept now, and writes only what changes. */
const change = (set: Setter, turn: (notices: Notice[]) => Notice[]) => {
	const before = keptNow();
	const after = turn(before);

	if (after !== before) set(keptAtom, after);
};

/** Keeps a notice. Its id and its time are given here. */
export const pushNoticeAtom = atom(
	null,
	(_get, set, notice: Omit<Notice, 'at' | 'id' | 'keptAt' | 'readAt'>) =>
		change(set, (notices) =>
			addNotice(notices, {
				...notice,
				id: crypto.randomUUID(),
				at: Date.now(),
			}),
		),
);

/** Marks as seen the pending notices that are chosen; none given, all of them. */
export const seeNoticesAtom = atom(
	null,
	(_get, set, isSeen: (notice: Notice) => boolean = () => true) =>
		change(set, (notices) => seeNotices(notices, isSeen, Date.now())),
);

/** Drops a notice. */
export const dismissNoticeAtom = atom(null, (_get, set, id: string) =>
	change(set, (notices) => notices.filter((notice) => notice.id !== id)),
);

/** Drops the ones that were seen. */
export const clearNoticesAtom = atom(null, (_get, set) =>
	change(set, (notices) => notices.filter(isPending)),
);

/** Takes the notices to the tabs that came back from the last run. */
export const followTabsAtom = atom(
	null,
	(_get, set, ids: ReadonlyMap<string, string>) =>
		change(set, (notices) => followTabs(notices, ids, Date.now())),
);

/** Leaves seen what waits for a tab that did not come back from the last run. */
export const settleNoticesAtom = atom(null, (_get, set, startedAt: number) =>
	change(set, (notices) => settleNotices(notices, startedAt, Date.now())),
);
