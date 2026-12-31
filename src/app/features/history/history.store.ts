import { atom } from 'jotai';
import { boardAtom } from '../board/boards.store.ts';
import { filesDirAtom } from '../files/files.store.ts';

/** What the window of the versions was opened on. */
export interface HistoryPlace {
	/** The folder whose files are listed. */
	dir: string;
	/** The file that is looked at; none, the list of all. */
	path?: string;
}

/** Where the window of the versions is. */
export const historyPlaceAtom = atom<HistoryPlace>({ dir: '' });

/** Opens the versions of a file; those of the folder at hand, when none is named. */
export const openHistoryAtom = atom(null, (get, set, path?: string) => {
	set(historyPlaceAtom, { dir: get(filesDirAtom) ?? '', path });
	set(boardAtom, 'history');
});
