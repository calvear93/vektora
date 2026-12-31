import { atom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import {
	closedTab,
	type ClosedTab,
	readHistory,
	remember,
} from './tab-history.model.ts';
import { type Tab } from './tabs.model.ts';

const keptAtom = atomWithStorage<unknown>('vektora.tab-history', []);

/** The tabs that were closed, the last one first; remembered between runs. */
export const tabHistoryAtom = atom(
	(get) => readHistory(get(keptAtom)),
	(_get, set, history: ClosedTab[]) => set(keptAtom, history),
);

/** Keeps a tab that closes, to open it again. */
export const rememberTabAtom = atom(null, (get, set, tab: Tab) => {
	const entry = closedTab(tab, crypto.randomUUID(), Date.now());

	if (entry) set(tabHistoryAtom, remember(get(tabHistoryAtom), entry));
});
