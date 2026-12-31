import { atom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';

/** How many folders and agents are remembered. */
export const RECENTS_KEPT = 8;

/**
 * What tells a folder from another, as the system does: its path, whatever its case
 * or its slashes.
 *
 * @param path - a folder
 *
 * @returns what two spellings of one folder share
 */
const folderKey = (path: string) => {
	let key = path.replaceAll('\\', '/').toLowerCase();

	while (key.endsWith('/')) key = key.slice(0, -1);

	return key;
};

/**
 * Puts a value first in a list of recents, once, and drops what is past the last
 * one kept.
 *
 * @param recents - the list, the last used first
 * @param value - what was just used
 *
 * @returns the list with it first
 */
export const remember = (recents: readonly string[], value: string) =>
	[
		value,
		...recents.filter((other) => folderKey(other) !== folderKey(value)),
	].slice(0, RECENTS_KEPT);

/** The folders opened as a project, the last one first; remembered. */
export const recentFoldersAtom = atomWithStorage<string[]>(
	'vektora.recent-folders',
	[],
	undefined,
	// read at once: one is added with no list on show, and the others stay
	{ getOnInit: true },
);

/** The harnesses agents were started from, the last one first; remembered. */
export const recentHarnessesAtom = atomWithStorage<string[]>(
	'vektora.recent-harnesses',
	[],
	undefined,
	{ getOnInit: true },
);

/** A folder was opened: it is the first of the recent ones. */
export const rememberFolderAtom = atom(null, (get, set, folder: string) => {
	set(recentFoldersAtom, remember(get(recentFoldersAtom), folder));
});

/** An agent was started from a harness: it is the first of the recent ones. */
export const rememberHarnessAtom = atom(null, (get, set, id: string) => {
	set(recentHarnessesAtom, remember(get(recentHarnessesAtom), id));
});

/** A folder is not there any more, or the person does not want it listed. */
export const forgetFolderAtom = atom(null, (get, set, folder: string) => {
	set(
		recentFoldersAtom,
		get(recentFoldersAtom).filter((other) => other !== folder),
	);
});
