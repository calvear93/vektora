import { atom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { type Scope } from './omnisearch.model.ts';

/** What the search is narrowed to while it is open; nothing while it is closed. */
export const searchAtom = atom<Scope | null>(null);

/** The ids of the last results chosen, the last first; remembered. */
export const searchRecentsAtom = atomWithStorage<string[]>(
	'vektora.search-recents',
	[],
);
