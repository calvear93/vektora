import { atom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { ipc } from '../../../ipc/ipc.ts';
import { type Spaces } from '../../diff-engine/diff.model.ts';
import { type DiffMode } from '../../viewers/diff/diff.view.ts';
import {
	type FileCounts,
	type FileVersions,
	type PartTarget,
} from '../git.model.ts';
import { gitTurnAtom, gitViewAtom, refreshGitAtom } from '../git.store.ts';
import { type ReviewNote } from './review.model.ts';

/** How changes are set out; remembered. */
export const diffModeAtom = atomWithStorage<DiffMode>(
	'vektora.diff-mode',
	'split',
	undefined,
	{ getOnInit: true },
);

export interface DiffLook {
	/** Whether the files are listed; nothing while the person did not say, and then they
	 * are when no panel lists them already. */
	hasFiles: boolean | null;
	hasFolds: boolean;
	ignoreEmpty: boolean;
	ignoreSpaces: Spaces;
}

/** What is shown of a change, and what is not taken for one; remembered. */
export const diffLookAtom = atomWithStorage<DiffLook>(
	'vektora.diff-look',
	{
		hasFiles: null,
		hasFolds: true,
		ignoreEmpty: false,
		ignoreSpaces: 'none',
	},
	undefined,
	{ getOnInit: true },
);

/** What was written about the changes and was not handed to an agent yet. */
export const reviewNotesAtom = atomWithStorage<ReviewNote[]>(
	'vektora.review-notes',
	[],
	undefined,
	{ getOnInit: true },
);

/** What a file was when the person said they saw it. */
export interface SeenFile {
	/** The lines it had gained and lost. */
	counts: string;
	/** What told its text; nothing when it was not on show. */
	id?: string | null;
}

/**
 * The files the person said they saw, by their folder and what tells them: one that
 * changed since is to be seen again.
 */
export const seenFilesAtom = atom<Record<string, SeenFile>>({});

/** A part that was written, and what was there before it. */
export interface WrittenPart {
	/** What tells the text it left. */
	after: string;
	dir: string;
	path: string;
	target: PartTarget;
	/** The text before; `null` when there was none. */
	text: string | null;
}

/** How many of the last parts can be undone. */
const UNDONE = 50;

/** The parts that were written, the last one at the end. */
export const writtenPartsAtom = atom<WrittenPart[]>([]);

/** What a person typed over a file in its change, and did not save. */
export interface Draft {
	/** The file it was typed over. */
	base: FileVersions;
	text: string;
}

/** What is typed and not saved, by the change it is in: it waits there for the person. */
export const draftsAtom = atom<Readonly<Record<string, Draft>>>({});

/** Has git's changes read again after something was written. */
const wroteAtom = atom(null, async (_get, set) => {
	set(gitTurnAtom, (turn) => turn + 1);
	await set(refreshGitAtom, true);
});

export interface PartToWrite {
	before: string | null;
	dir: string;
	/** What tells the text it is written over. */
	expected: string | null;
	path: string;
	target: PartTarget;
	text: string;
}

/**
 * Writes a file, or what is staged of it, if it is still what was shown, and remembers
 * what there was.
 *
 * @returns whether it was written
 */
export const writePartAtom = atom(
	null,
	async (get, set, { before, ...part }: PartToWrite) => {
		const after = await ipc().git.writePart(part);

		if (after !== null)
			set(writtenPartsAtom, [
				...get(writtenPartsAtom).slice(1 - UNDONE),
				{
					after,
					dir: part.dir,
					path: part.path,
					target: part.target,
					text: before,
				},
			]);
		await set(wroteAtom);

		return after !== null;
	},
);

/**
 * Puts back what there was before the last part was written, if nobody wrote over it.
 *
 * @returns whether it could; nothing when there is nothing to undo
 */
export const undoPartAtom = atom(null, async (get, set) => {
	const parts = get(writtenPartsAtom);
	const last = parts.at(-1);

	if (!last) return;

	const { after, dir, path, target, text } = last;

	set(writtenPartsAtom, parts.slice(0, -1));

	// there was nothing staged of it: it is taken out, not left empty
	if (text === null) await ipc().git.unstage(dir, [path]);

	const isDone =
		text === null ||
		(await ipc().git.writePart({
			dir,
			expected: after,
			path,
			target,
			text,
		})) !== null;

	await set(wroteAtom);

	return isDone;
});

export interface CountsView {
	counts: FileCounts[];
	root: string;
}

/** The lines each changed file gained and lost, for the lists that show them. */
export const gitCountsAtom = atom<CountsView | null>(null);

/** Reads them for the repository on show. */
export const loadCountsAtom = atom(null, async (get, set) => {
	const status = get(gitViewAtom)?.status;

	if (!status || status.untrusted.length > 0) return;

	const untracked = status.files.flatMap(({ path, unstaged }) =>
		unstaged === 'untracked' ? [path] : [],
	);
	const counts =
		status.files.length > 0
			? await ipc()
					.git.counts(status.root, untracked)
					.catch(() => [])
			: [];
	const before = get(gitCountsAtom);

	if (get(gitViewAtom)?.status?.root !== status.root) return;
	// nothing new: nothing is drawn again
	if (
		before?.root === status.root &&
		JSON.stringify(before.counts) === JSON.stringify(counts)
	)
		return;

	set(gitCountsAtom, { counts, root: status.root });
});
