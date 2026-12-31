import { atom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { joinPath, tidyPath } from '../files/files.model.ts';
import { DIFF_PANE, shownDiffAtom } from '../git/git.store.ts';
import { activePaneAtom } from '../workspace/workspace.store.ts';
import { type TimelineFilter } from './timeline.model.ts';

/** Whether the timeline is unfolded; remembered. Folded, it reads nothing. */
export const timelineOpenAtom = atomWithStorage('vektora.timeline-open', false);

/** What it tells; remembered. */
export const timelineFilterAtom = atomWithStorage<TimelineFilter>(
	'vektora.timeline-filter',
	'all',
);

/** The last file that was on show: a terminal does not take it away. */
export const lastFileAtom = atom<string | null>(null);

/** The file on show, or the one whose changes are; none in any other tab. */
const fileOnShowAtom = atom((get) => {
	const pane = get(activePaneAtom);

	if (pane?.document) return tidyPath(pane.document.path);
	if (pane?.id !== DIFF_PANE) return null;

	const shown = get(shownDiffAtom);

	return shown && joinPath(shown.dir, shown.historyOf ?? shown.path);
});

/** The file the timeline is of. */
export const timelineFileAtom = atom(
	(get) => get(fileOnShowAtom) ?? get(lastFileAtom),
);
