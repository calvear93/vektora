import { atom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import {
	focusPaneAtom,
	openPaneAtom,
	updatePaneAtom,
	workspaceAtom,
} from '../../workspace/workspace.store.ts';
import { type Decision } from '../../viewers/merge/merge-result.model.ts';

/** The file whose conflict is on show. */
export interface ShownConflict {
	dir: string;
	path: string;
}

export const shownConflictAtom = atom<ShownConflict | null>(null);

/** The pane conflicts are settled in: one for the window. */
export const MERGE_PANE = 'merge';

/** Shows a conflict in the tab they are settled in, which opens when it is not. */
export const showConflictAtom = atom(null, (get, set, shown: ShownConflict) => {
	set(shownConflictAtom, shown);

	if (
		get(workspaceAtom).tabs.some(({ panes }) =>
			panes.some(({ id }) => id === MERGE_PANE),
		)
	) {
		// the pane follows the conflict it shows, whichever repository it is of
		set(updatePaneAtom, { change: { cwd: shown.dir }, paneId: MERGE_PANE });

		return set(focusPaneAtom, MERGE_PANE);
	}

	set(
		openPaneAtom,
		{
			id: MERGE_PANE,
			kind: 'merge',
			launch: { args: [], command: '', cwd: shown.dir, env: {} },
			title: 'Merge',
		},
		{ icon: 'git-merge' },
	);
});

/** A conflict that is halfway settled: nothing of it is in the file yet. */
export interface MergeDraft {
	decided: Array<[number, Decision]>;
	lines: string[];
	/** What tells the file and both sides it was begun over. */
	of: string;
	starts: number[];
}

/** How many drafts are kept, and the longest of them. */
const KEPT = 12;
const LONGEST = 300_000;

/** The drafts, by the folder and the path of their file; they outlive the window. */
const draftsAtom = atomWithStorage<Record<string, MergeDraft>>(
	'vektora.merge-drafts',
	{},
	undefined,
	{ getOnInit: true },
);

export const mergeDraftsAtom = atom((get) => get(draftsAtom));

const keyOf = ({ dir, path }: ShownConflict) => `${dir}|${path}`;

/** The draft of a file, when it is of the same conflict. */
export const draftOf = (
	drafts: Record<string, MergeDraft>,
	shown: ShownConflict,
	of: string,
) => {
	const draft = drafts[keyOf(shown)];

	return draft?.of === of ? draft : undefined;
};

/** Keeps the draft of a file, or forgets it. */
export const keepDraftAtom = atom(
	null,
	(get, set, shown: ShownConflict, draft: MergeDraft | null) => {
		const others = Object.entries(get(draftsAtom)).filter(
			([key]) => key !== keyOf(shown),
		);
		const isShort =
			draft &&
			draft.lines.reduce((sum, line) => sum + line.length + 1, 0) <
				LONGEST;

		set(
			draftsAtom,
			Object.fromEntries([
				...others.slice(1 - KEPT),
				...(isShort ? [[keyOf(shown), draft] as const] : []),
			]),
		);
	},
);

export interface MergeLook {
	hasBase: boolean;
	hasFolds: boolean;
}

/** What is shown of a merge; remembered. */
export const mergeLookAtom = atomWithStorage<MergeLook>(
	'vektora.merge-look',
	{ hasBase: false, hasFolds: true },
	undefined,
	{ getOnInit: true },
);
