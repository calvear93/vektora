import { tidyPath } from './files.model.ts';

/** The folders that were gone to, and the one that is at. */
export interface FolderTrail {
	at: number;
	dirs: readonly string[];
}

export const NO_FOLDERS: FolderTrail = { at: -1, dirs: [] };

/** How many folders are kept. */
const KEPT = 60;

const isSame = (one: string | undefined, other: string) =>
	one !== undefined &&
	tidyPath(one).toLowerCase() === tidyPath(other).toLowerCase();

/**
 * A trail once another folder is gone to. The one that was on show is part of the way:
 * the tree follows the tabs, and may be where nobody went by hand.
 *
 * @param trail - the trail
 * @param from - the folder on show
 * @param to - the one that is gone to
 *
 * @returns the trail
 */
export const goInto = (
	{ at, dirs }: FolderTrail,
	from: string | undefined,
	to: string,
): FolderTrail => {
	const next = dirs.slice(0, at + 1);

	if (from && !isSame(next.at(-1), from)) next.push(tidyPath(from));
	if (!isSame(next.at(-1), to)) next.push(tidyPath(to));

	const kept = next.slice(-KEPT);

	return { at: kept.length - 1, dirs: kept };
};

/**
 * Where back, or on, leads from the folder on show.
 *
 * @param trail - the trail
 * @param from - the folder on show
 * @param by - back or on
 *
 * @returns the place in the trail; nothing when there is nowhere to go
 */
export const placeAt = (
	{ at, dirs }: FolderTrail,
	from: string | undefined,
	by: -1 | 1,
): number | undefined => {
	// the tab took the tree somewhere else: back is to where it was
	const isAway = by === -1 && from !== undefined && !isSame(dirs[at], from);
	const next = isAway ? at : at + by;

	return dirs[next] === undefined ? undefined : next;
};
