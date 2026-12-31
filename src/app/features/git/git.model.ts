/*
 * What the core tells of a git repository, and what the interface reads in it.
 * The shapes mirror those of `src-tauri/src/git.rs`.
 */

/** What happened to a file. `untracked` is only ever said of what is not staged. */
export type GitFileState =
	'added' | 'deleted' | 'modified' | 'renamed' | 'untracked';

/**
 * How the two sides of a conflict clash. "Us" is what the folder is on, whoever wrote
 * it: in a rebase, that is the other branch.
 */
export type ConflictKind =
	| 'addedByThem'
	| 'addedByUs'
	| 'bothAdded'
	| 'bothDeleted'
	| 'bothModified'
	| 'deletedByThem'
	| 'deletedByUs';

export interface GitFile {
	/** Its merge is not settled. */
	conflict: boolean;
	conflictKind: ConflictKind | null;
	/** Where a renamed file was. */
	originalPath: string | null;
	/** From the root of the repository, with `/`. */
	path: string;
	staged: GitFileState | null;
	unstaged: GitFileState | null;
}

/** Something git began and stopped in, for the person to settle. */
export type GitOperation = 'cherryPick' | 'merge' | 'rebase' | 'revert';

export interface GitStatus {
	ahead: number;
	behind: number;
	/** `null` when the head is detached. */
	branch: string | null;
	detached: boolean;
	files: GitFile[];
	/** The commit the head is on; `null` before the first one. */
	head: string | null;
	/** What git left halfway, waiting for the person; `null` when nothing. */
	operation: GitOperation | null;
	/** The folder of the repository. */
	root: string;
	/**
	 * What the repository would have git run (settings that name a program, hooks)
	 * while the person has not said they trust it: nothing else of it is read.
	 */
	untrusted: string[];
	upstream: string | null;
}

export interface GitBranch {
	/** Commits it has that its upstream does not, and the other way round. */
	ahead: number;
	behind: number;
	current: boolean;
	/** When its last commit was made, in ISO 8601. */
	date: string;
	/** Whether the branch it follows is not in the remote any more. */
	gone: boolean;
	/** `main`, or `origin/main` for a remote one. */
	name: string;
	remote: boolean;
	/** What its last commit says. */
	subject: string;
	upstream: string | null;
}

/** How a branch that went its own way is brought together with its remote. */
export type PullHow = 'ff' | 'merge' | 'rebase';

/** Something git is told to do. The shapes are those of `GitAction` in the core. */
export type GitAction =
	| { from: string; kind: 'branch'; name: string }
	| { from: string; kind: 'rename'; to: string }
	| { hash: string; kind: 'cherryPick' | 'revert' }
	| { hash: string; kind: 'tag'; name: string }
	| { how: PullHow; kind: 'integrate' | 'pull' }
	| { index: number; kind: 'stashApply' | 'stashDrop' | 'stashPop' }
	| { kind: 'abort' | 'continue' | 'fetch' | 'fetchAll' | 'skip' }
	| { kind: 'amend'; message: string }
	| { kind: 'delete' | 'merge' | 'rebase'; name: string };

/** A commit, as the graph of the branches draws it. */
export interface GraphCommit {
	author: string;
	date: string;
	/** The whole hash. */
	hash: string;
	parents: string[];
	/** What points at it: `HEAD`, `main`, `origin/main`, `tag: v1`. */
	refs: string[];
	subject: string;
}

/** All a commit says of itself, and how much it changed. */
export interface CommitSummary {
	author: string;
	/** ISO 8601. */
	date: string;
	deletions: number;
	files: number;
	/** The whole hash. */
	hash: string;
	insertions: number;
	/** The whole message: its first line is the subject. */
	message: string;
	/** What points at it: `HEAD`, `main`, `origin/main`, `tag: v1`. */
	refs: string[];
}

/** A file a commit changed. */
export interface ChangedFile {
	path: string;
	state: GitFileState;
	/** The commit it is read from, when it is not the one that was asked for. */
	source?: string;
}

/** A file before and after a change. */
export interface FileVersions {
	/**
	 * What tells each from any other text; `null` for one that is not there. It is given
	 * back with a change, which is made only if it still holds.
	 */
	modifiedId: string | null;
	originalId: string | null;
	/** Whether one of them is not text: neither is given then. */
	binary: boolean;
	modified: string;
	original: string;
	/** Whether one of them is longer than what is given of it. */
	truncated: boolean;
	/** Why the change is taken or left whole; `null` when it can be by parts. */
	whole: WholeReason | null;
}

/** Why a file is not taken by parts. */
export type WholeReason =
	'binary' | 'encoding' | 'filter' | 'link' | 'submodule' | 'truncated';

/** What a change of a part of a file is written to. */
export type PartTarget = 'file' | 'index';

/** The lines a file gained and lost. */
export interface FileCounts {
	added: number;
	path: string;
	removed: number;
	staged: boolean;
}

/** A side of a conflict, by the name the person knows it by. */
export interface ConflictSide {
	/** What the commit it brings says, when it is one. */
	detail: string;
	/** The branch, or the short hash of the commit. */
	name: string;
	/** What the file says there; `null` when that side does not have it. */
	text: string | null;
}

/** What there is to settle in a file two sides changed. */
export interface Conflict {
	currentId: string | null;
	/** What both started from; `null` when the file was not there. */
	base: string | null;
	/** The file as it is, with the marks git left in it. */
	current: string | null;
	kind: ConflictKind;
	operation: GitOperation | null;
	ours: ConflictSide;
	path: string;
	theirs: ConflictSide;
	whole: WholeReason | null;
}

/** How a conflict is settled: with a text, with one side whole, or with no file. */
export type Resolution =
	| { expected: string | null; kind: 'text'; text: string }
	| { kind: 'delete' | 'ours' | 'theirs' };

/** Lines that follow each other and were written by the same commit. */
export interface BlamePart {
	author: string;
	count: number;
	/** `null` for lines that are in no commit yet. */
	hash: string | null;
	/** The first line, from 1. */
	line: number;
	subject: string;
	/** Seconds since 1970. */
	time: number;
	/** What the file was called in that commit. */
	path: string;
	/** The commit before it that has the file; `null` in the one that made it. */
	previous: string | null;
	/** What the file was called there. */
	previousPath: string | null;
}

/** Who wrote each line of a file, and what the file is called in its repository. */
export interface FileBlame {
	/** The top of the repository. */
	dir: string;
	parts: BlamePart[];
	path: string;
}

/** A commit that changed a file, and what the file was called there. */
export interface FileCommit extends GitCommit {
	originalPath: string | null;
	path: string;
}

/** Where the two versions of a file are taken from: a state of the folder, or a commit. */
export type DiffSource = 'staged' | 'unstaged' | (string & {});

/** A folder a repository is worked on in, on a branch of its own. */
export interface Worktree {
	/** The branch it is on; nothing when it is on a commit. */
	branch: string | null;
	isCurrent: boolean;
	/** Whether its folder is not there any more. */
	isGone: boolean;
	/** Whether it is the one that has the repository in it. */
	isMain: boolean;
	path: string;
}

export interface GitStash {
	index: number;
	message: string;
}

export interface GitCommit {
	author: string;
	/** ISO 8601. */
	date: string;
	/** The short hash. */
	hash: string;
	subject: string;
}

const MINUTE = 60_000;

/** The units a time is told in, from the longest, with how long each lasts. */
const UNITS = [
	['year', 365 * 24 * 60 * MINUTE],
	['month', 30 * 24 * 60 * MINUTE],
	['week', 7 * 24 * 60 * MINUTE],
	['day', 24 * 60 * MINUTE],
	['hour', 60 * MINUTE],
	['minute', MINUTE],
] as const;

/**
 * How long ago something was, in the longest unit that fits.
 *
 * @param date - when it was, in ISO 8601
 * @param locale - the locale
 * @param now - the moment to compare with
 *
 * @returns «3 days ago»; empty for what is not a date
 */
export const agoOf = (date: string, locale: string, now = Date.now()) => {
	const passed = now - Date.parse(date);

	if (Number.isNaN(passed)) return '';

	const format = new Intl.RelativeTimeFormat(locale, {
		numeric: 'auto',
		style: 'short',
	});
	const [unit, length] = UNITS.find(([, size]) => passed >= size) ?? [];

	return unit
		? format.format(-Math.floor(passed / length), unit)
		: format.format(0, 'second');
};

/** The tones of the kit a state of a file can take. */
export type GitTone = 'danger' | 'info' | 'neutral' | 'success' | 'warning';

/**
 * The files with something staged.
 *
 * @param status - the state of the repository
 *
 * @returns its staged files
 */
export const stagedFiles = (status: GitStatus) =>
	status.files.filter((file) => file.staged !== null);

/**
 * The files with changes that are not staged. A file with both kinds of changes is
 * also among the staged ones.
 *
 * @param status - the state of the repository
 *
 * @returns its files with unstaged changes
 */
export const unstagedFiles = (status: GitStatus) =>
	status.files.filter((file) => file.unstaged !== null);

/**
 * The paths that take files out of what is staged: a renamed file is two changes
 * there, the new name and the old one that went, and both leave together.
 *
 * @param files - the files
 *
 * @returns their paths, with where each renamed one was
 */
export const unstagedPaths = (
	files: ReadonlyArray<{ originalPath?: string | null; path: string }>,
) =>
	files.flatMap(({ originalPath, path }) =>
		originalPath ? [path, originalPath] : [path],
	);

/**
 * The name of a file, without its folder.
 *
 * @param path - the path of the file
 *
 * @returns its name
 */
export const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/**
 * The folder of a file, from the root of its repository.
 *
 * @param path - the path of the file
 *
 * @returns its folder; empty for a file at the root
 */
export const fileFolder = (path: string) =>
	path.slice(0, Math.max(0, path.lastIndexOf('/')));

const LETTERS = {
	added: 'A',
	deleted: 'D',
	modified: 'M',
	renamed: 'R',
	untracked: 'U',
} as const satisfies Record<GitFileState, string>;

const TONES = {
	added: 'success',
	deleted: 'danger',
	modified: 'warning',
	renamed: 'info',
	untracked: 'success',
} as const satisfies Record<GitFileState, GitTone>;

/**
 * The letter that stands for a state, as editors show it.
 *
 * @param state - what happened to a file
 *
 * @returns its letter
 */
export const stateLetter = (state: GitFileState) => LETTERS[state];

/**
 * The tone of a state. The letter says the state: the color only helps.
 *
 * @param state - what happened to a file; none, or one the app does not know
 *
 * @returns its tone
 */
export const stateTone = (state: GitFileState | null | undefined): GitTone =>
	(state ? (TONES as Partial<Record<string, GitTone>>)[state] : undefined) ??
	'neutral';

/**
 * Whether a commit can be made: something changed, nothing is in conflict and there
 * is a message. With nothing staged, every change is what is committed.
 *
 * @param status - the state of the repository
 * @param message - the message of the commit
 *
 * @returns whether it can be made
 */
export const canCommit = (
	status: GitStatus | null | undefined,
	message: string,
) =>
	Boolean(status) &&
	message.trim() !== '' &&
	status!.files.length > 0 &&
	!status!.files.some((file) => file.conflict);

/**
 * What is worth doing with the remote of the branch.
 *
 * @param status - the state of the repository
 *
 * @returns `publish` a branch that follows none; `pull` first what the remote has;
 * then `push`; with nothing to bring or send, `fetch` looks for news
 */
export const syncStep = (
	status: GitStatus,
): 'fetch' | 'publish' | 'pull' | 'push' => {
	if (status.detached) return 'fetch';
	if (status.upstream === null) return 'publish';
	if (status.behind > 0) return 'pull';

	return status.ahead > 0 ? 'push' : 'fetch';
};
