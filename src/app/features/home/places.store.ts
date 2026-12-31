import { atom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { ipc } from '../../ipc/ipc.ts';
import { folderKey } from '../workspace/folder-look.model.ts';
import {
	forgetPlace,
	leavePlace,
	notePlace,
	type Place,
	readPlaces,
} from './places.model.ts';
import { recentFoldersAtom, recentHarnessesAtom } from './recents.store.ts';

// read at once: a folder may be noted before anything shows the list
const keptAtom = atomWithStorage<unknown>(
	'vektora.recent-places',
	null,
	undefined,
	{ getOnInit: true },
);

/**
 * The folders that were worked in, the last one first; remembered on this computer. It
 * starts with what the home view remembers.
 */
export const recentPlacesAtom = atom(
	(get): Place[] =>
		readPlaces(get(keptAtom)) ??
		[
			...get(recentFoldersAtom).map((path): Place => ({
				kind: 'terminal',
				path,
			})),
			// the id of a harness is its folder
			...get(recentHarnessesAtom).map((path): Place => ({
				kind: 'agent',
				path,
			})),
		].reduceRight<Place[]>(notePlace, []),
	(_get, set, places: Place[]) => set(keptAtom, places),
);

/**
 * Whether a folder is the one of the person: every terminal starts there, so being in it
 * says nothing.
 *
 * @param path - the folder
 *
 * @returns whether it is
 */
export const isHomeFolder = async (path: string) => {
	if (/^~[/\\]?$/u.test(path)) return true;

	try {
		const { home } = await ipc().files.places();

		return home !== null && folderKey(home) === folderKey(path);
	} catch {
		return false;
	}
};

/** A folder was opened, or a terminal closed in it: it is the first of the last ones. */
export const notePlaceAtom = atom(
	null,
	async (
		get,
		set,
		{ kind, path }: { kind?: Place['kind']; path: string | undefined },
	) => {
		if (!path || (await isHomeFolder(path))) return;

		const places = get(recentPlacesAtom);

		set(
			recentPlacesAtom,
			kind ? notePlace(places, { kind, path }) : leavePlace(places, path),
		);
	},
);

/** The person does not want a folder listed. */
export const forgetPlaceAtom = atom(null, (get, set, path: string) =>
	set(recentPlacesAtom, forgetPlace(get(recentPlacesAtom), path)),
);
