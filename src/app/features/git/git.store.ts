import { toast } from '#libs/ui-core';
import { atom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { appTexts } from '../../i18n/texts.hook.ts';
import { appErrorOf, errorDetail, errorText } from '../../ipc/app-error.ts';
import { ipc } from '../../ipc/ipc.ts';
import { nameOf } from '../files/files.model.ts';
import {
	activePaneAtom,
	focusPaneAtom,
	focusTabAtom,
	openPaneAtom,
	updatePaneAtom,
	workspaceAtom,
} from '../workspace/workspace.store.ts';
import { readGitStatus } from './git-status.ts';
import {
	type DiffSource,
	type GitBranch,
	type GitStash,
	type GitStatus,
} from './git.model.ts';

/** The folder git is asked about: the one the current pane is in. */
export const gitDirAtom = atom((get) => {
	const pane = get(activePaneAtom);

	return pane?.cwd ?? pane?.launch.cwd;
});

export interface GitView {
	/** The folder this was read for. */
	dir: string | undefined;
	/** Nothing when the folder is in no repository. */
	status: GitStatus | null;
	/** Why it could not be read. */
	error?: string;
}

/** What git says of the folder of the current pane; nothing until it was read. */
export const gitViewAtom = atom<GitView | null>(null);

/** Whether git is being asked, or told, something. */
export const gitBusyAtom = atom(false);

/** Whether what git is doing now talks to a server: that can be stopped. */
export const gitRemoteAtom = atom(false);

/** The change on show: a file of a repository, and where its two versions are from. */
export interface ShownDiff {
	dir: string;
	path: string;
	source: DiffSource;
	/** The file whose history is gone through, by the name it has now. */
	historyOf?: string;
	/** Where a renamed file was. */
	originalPath?: string | null;
	/** What was put aside, when the change is of it. */
	stash?: GitStash;
	/** What it is, when git does not know of it: a version the app kept. */
	title?: string;
}

/** The change being looked at; none when no change is on show. */
export const shownDiffAtom = atom<ShownDiff | null>(null);

/** The pane changes are looked at in: one for the window. */
export const DIFF_PANE = 'diff';

/** The commit the history is opened on, by its hash or its start; none in particular. */
export const shownCommitAtom = atom<string | null>(null);

/** The message of the next commit: kept while the panel is closed. */
export const gitMessageAtom = atom('');

/** The agent that was asked for a commit message and has not handed it over yet. */
export interface CommitAsk {
	agentId: string;
	paneId: string;
	title: string;
}

/** The agent a commit message is waited from; none when none was asked. */
export const commitAskAtom = atom<CommitAsk | null>(null);

/** The panes of the agents the person looked at, from the last one. */
export const lastAgentPanesAtom = atom<string[]>([]);

/** The branches of the repository, read when the person asks for them. */
export const gitBranchesAtom = atom<GitBranch[]>([]);

/** What is put aside in the repository, the latest first. */
export const gitStashesAtom = atom<GitStash[]>([]);

/** Grows each time git was told something: what was read of it is read again. */
export const gitTurnAtom = atom(0);

/**
 * What goes wrong as a person can read it.
 *
 * @param error - what was thrown
 *
 * @returns its text
 */
export const reason = (error: unknown) => errorText(error, appTexts());

/** The repository that tells its changes, and how many times it did. */
export interface FollowedFolder {
	/** Grows when a file of the person changed. */
	filesTurn: number;
	/** Its root; none when nobody tells, and it is looked at every so often. */
	root: string | null;
}

export const followedFolderAtom = atom<FollowedFolder>({
	filesTurn: 0,
	root: null,
});

/**
 * Reads the changes of the folder of the current pane. `isFresh` when git was just
 * told something.
 */
export const refreshGitAtom = atom(
	null,
	async (get, set, isFresh?: boolean) => {
		const dir = get(gitDirAtom);

		if (!dir) return set(gitViewAtom, { dir, status: null });

		try {
			const status = await readGitStatus(dir, { isFresh });
			const shown = get(gitViewAtom);

			// the person went to another folder meanwhile: this is not about it
			if (get(gitDirAtom) !== dir) return;
			// nothing new: nothing is drawn again
			if (shown?.dir === dir && shown.status === status && !shown.error)
				return;

			set(gitViewAtom, { dir, status });
		} catch (error) {
			if (get(gitDirAtom) === dir)
				set(gitViewAtom, { dir, error: reason(error), status: null });
		}
	},
);

/** Reads the branches of the repository. */
export const loadBranchesAtom = atom(null, async (get, set) => {
	const dir = get(gitDirAtom);

	if (!dir) return;

	try {
		const branches = await ipc().git.branches(dir);

		if (get(gitDirAtom) === dir) set(gitBranchesAtom, branches);
	} catch {
		set(gitBranchesAtom, []);
	}
});

/** Reads what is put aside in the repository. */
export const loadStashesAtom = atom(null, async (get, set) => {
	const dir = get(gitDirAtom);

	if (!dir) return;

	const stashes = await ipc()
		.git.stashes(dir)
		.catch(() => []);

	if (get(gitDirAtom) === dir) set(gitStashesAtom, stashes);
});

/**
 * Opens the history of the repository of the current pane in a tab of its own, or
 * goes to it when it is open; on a commit, when one is given.
 */
export const openHistoryAtom = atom(null, (get, set, hash?: string) => {
	const root = get(gitViewAtom)?.status?.root ?? get(gitDirAtom);

	if (!root) return;

	const id = `history:${root}`;

	set(shownCommitAtom, hash ?? null);

	if (get(workspaceAtom).tabs.some((tab) => tab.id === id))
		return set(focusTabAtom, id);

	set(
		openPaneAtom,
		{
			id,
			kind: 'history',
			launch: { args: [], command: '', cwd: root, env: {} },
			// the folder is told under it
			title: 'Git',
		},
		{ icon: 'git-commit' },
	);
});

/** Shows a change in the tab changes are looked at in, which opens when it is not. */
export const showDiffAtom = atom(null, (get, set, shown: ShownDiff) => {
	set(shownDiffAtom, shown);

	if (
		get(workspaceAtom).tabs.some(({ panes }) =>
			panes.some(({ id }) => id === DIFF_PANE),
		)
	) {
		// the pane follows what it shows: with two worktrees open, what is staged
		// from it goes to the repository of the change, not to the first one
		set(updatePaneAtom, { change: { cwd: shown.dir }, paneId: DIFF_PANE });

		return set(focusPaneAtom, DIFF_PANE);
	}

	set(
		openPaneAtom,
		{
			id: DIFF_PANE,
			kind: 'diff',
			launch: { args: [], command: '', cwd: shown.dir, env: {} },
			title: 'Diff',
		},
		{ icon: 'columns' },
	);
});

/** What is asked of git and not done yet: one thing at a time, in the order asked. */
const asked = { count: 0, isWide: false, last: Promise.resolve() };

/**
 * Does something with git and reads the changes again. What goes wrong is told, and
 * so is what went well when there is something to say.
 *
 * What is asked while something else runs waits for its turn, so that no press is
 * lost; the changes are read once, after the last of them. An action that only moves
 * changes in and out of what is staged (`scope: 'index'`) leaves branches and what
 * is put aside as they are, and they are not read again for it.
 */
export const gitRunAtom = atom(
	null,
	async (
		get,
		set,
		{
			done,
			isRemote = false,
			run,
			scope = 'all',
		}: {
			/** Whether it talks to a server: it may take long, and can be stopped. */
			isRemote?: boolean;
			/** What to say once it is done. */
			done?: string | ((result: unknown) => string);
			run: (dir: string) => Promise<unknown>;
			/** What it may change of the repository. */
			scope?: 'all' | 'index';
		},
	) => {
		const dir = get(gitDirAtom);

		if (!dir) return false;

		const where = get(gitViewAtom)?.status;
		const turn = asked.last.then(async () => {
			try {
				set(gitRemoteAtom, isRemote);

				const result = await run(dir);
				const said = typeof done === 'function' ? done(result) : done;

				if (said)
					toast(said, {
						tone: 'success',
						// asked from anywhere: of which repository it was
						...(isRemote &&
							where && {
								description: [nameOf(where.root), where.branch]
									.filter(Boolean)
									.join(' · '),
							}),
					});

				return true;
			} catch (error) {
				// what git said stays under the words of the app, when they are others
				toast(reason(error), {
					description: errorDetail(error, appTexts()),
					tone:
						appErrorOf(error).code === 'git.cancelled'
							? 'info'
							: 'danger',
				});

				return false;
			}
		});

		asked.count += 1;
		asked.isWide ||= scope === 'all';
		asked.last = turn.then(() => undefined);
		set(gitBusyAtom, true);

		const isDone = await turn;

		asked.count -= 1;

		// more is waiting: the changes are read after the last one
		if (asked.count > 0) return isDone;

		const { isWide } = asked;

		asked.isWide = false;
		set(gitBusyAtom, false);
		set(gitRemoteAtom, false);
		set(gitTurnAtom, (count) => count + 1);
		await Promise.all([
			set(refreshGitAtom, true),
			...(isWide ? [set(loadBranchesAtom), set(loadStashesAtom)] : []),
		]);

		return isDone;
	},
);
