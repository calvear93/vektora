import { atom } from 'jotai';
import { boardAtom } from '../../board/boards.store.ts';

/** The harness the window of the agents is on, by id; none, the first of its list. */
export const boardHarnessAtom = atom<string | null>(null);

/** Opens the window of the agents, on a harness when one is told. */
export const openAgentsBoardAtom = atom(
	null,
	(_get, set, harnessId?: string) => {
		if (harnessId) set(boardHarnessAtom, harnessId);
		set(boardAtom, 'agents');
	},
);
