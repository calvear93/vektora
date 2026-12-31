import { errorWords } from '../../ipc/error-words.ts';
import { atom } from 'jotai';
import { ipc } from '../../ipc/ipc.ts';
import { showItemAtom } from '../../layout/layout.store.ts';
import { pinnedRootAtom } from '../files/files.store.ts';
import { openTerminalAtom } from '../workspace/workspace.store.ts';
import { rememberFolderAtom } from './recents.store.ts';

/** Why a folder could not be opened, until the next one is. */
export const folderErrorAtom = atom<string | null>(null);

/**
 * Opens a folder as the project of the window: the files show it and a terminal
 * starts in it.
 */
export const openFolderAtom = atom(null, (_get, set, folder: string) => {
	set(folderErrorAtom, null);
	// its terminal is in it: the files follow that one
	set(pinnedRootAtom, null);
	// its files are shown beside the tabs
	set(showItemAtom, 'files');
	set(rememberFolderAtom, folder);
	set(openTerminalAtom, undefined, folder);
});

/** Asks the person for a folder and opens it. */
export const pickFolderAtom = atom(null, async (_get, set) => {
	try {
		const folder = await ipc().folderPick();

		if (folder) set(openFolderAtom, folder);
	} catch (error) {
		set(folderErrorAtom, errorWords(error));
	}
});
