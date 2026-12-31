import { folderKey } from '../workspace/folder-look.model.ts';

/** How a folder was last used: with only a terminal in it, or with an agent. */
export type PlaceKind = 'agent' | 'terminal';

/** A folder that was worked in. */
export interface Place {
	kind: PlaceKind;
	path: string;
}

/** How many folders are remembered. */
export const PLACES_KEPT = 30;

/**
 * Puts a folder first among the last ones, once.
 *
 * @param places - the last folders, the last used first
 * @param place - the one just used
 *
 * @returns the folders to keep
 */
export const notePlace = (places: readonly Place[], place: Place): Place[] =>
	[
		place,
		...places.filter(
			({ path }) => folderKey(path) !== folderKey(place.path),
		),
	].slice(0, PLACES_KEPT);

/**
 * Puts the folder of a terminal that closes first. One that was known goes on being
 * opened as it was: a terminal closed in the folder of an agent does not change it.
 *
 * @param places - the last folders, the last used first
 * @param path - the folder the terminal was in
 *
 * @returns the folders to keep
 */
export const leavePlace = (places: readonly Place[], path: string): Place[] =>
	notePlace(
		places,
		places.find((place) => folderKey(place.path) === folderKey(path)) ?? {
			kind: 'terminal',
			path,
		},
	);

/**
 * Takes a folder out of the last ones.
 *
 * @param places - the last folders
 * @param path - the one to forget
 *
 * @returns the ones that are left
 */
export const forgetPlace = (places: readonly Place[], path: string): Place[] =>
	places.filter((place) => folderKey(place.path) !== folderKey(path));

/**
 * What was kept of the last folders, whatever is found there: what is not a folder is
 * passed over.
 *
 * @param value - what was kept
 *
 * @returns the folders; nothing when none were ever kept
 */
export const readPlaces = (value: unknown): Place[] | undefined => {
	if (!Array.isArray(value)) return undefined;

	return value
		.flatMap((place: null | Partial<Record<keyof Place, unknown>>) =>
			typeof place?.path === 'string' && place.path !== ''
				? [
						{
							kind:
								place.kind === 'agent'
									? ('agent' as const)
									: ('terminal' as const),
							path: place.path,
						},
					]
				: [],
		)
		.slice(0, PLACES_KEPT);
};
