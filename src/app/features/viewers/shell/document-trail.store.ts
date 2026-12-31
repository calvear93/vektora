import { atom } from 'jotai';
import { openDocumentAtom } from '../../workspace/workspace.store.ts';

/** The documents gone through by their links, and the one that is at. */
export interface DocumentTrail {
	at: number;
	paths: readonly string[];
}

/** How many documents are kept. */
const KEPT = 50;

export const documentTrailAtom = atom<DocumentTrail>({ at: -1, paths: [] });

/**
 * Where a document is in a trail: the one that is at, or the last time it was gone
 * through, for who came to it by its tab.
 *
 * @param trail - the trail
 * @param path - the document
 *
 * @returns its place; -1 when it is not in it
 */
export const placeOf = ({ at, paths }: DocumentTrail, path: string) =>
	paths[at] === path ? at : paths.lastIndexOf(path);

/** Opens the document a link of another one leads to, and remembers the way back. */
export const followDocumentAtom = atom(
	null,
	(
		get,
		set,
		{ from, line, to }: { from: string; to: string; line?: number },
	) => {
		if (from !== to) {
			const trail = get(documentTrailAtom);
			const at = placeOf(trail, from);
			const before = at === -1 ? [from] : trail.paths.slice(0, at + 1);
			const paths = [...before, to].slice(-KEPT);

			set(documentTrailAtom, { at: paths.length - 1, paths });
		}

		set(openDocumentAtom, { path: to, ...(line && { line }) });
	},
);

/** Goes back, or on, along the documents that were gone through. */
export const stepDocumentAtom = atom(
	null,
	(get, set, { by, from }: { by: -1 | 1; from: string }) => {
		const trail = get(documentTrailAtom);
		const at = placeOf(trail, from) + by;
		const path = trail.paths[at];

		if (path === undefined || placeOf(trail, from) === -1) return;

		set(documentTrailAtom, { at, paths: trail.paths });
		set(openDocumentAtom, { path });
	},
);
