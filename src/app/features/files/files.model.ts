import { fold, hasWords, isApplePlatform, searchWords } from '#libs/ui-core';
import { type FileEntry } from '../../ipc/ipc.model.ts';
import { type GitFile, type GitStatus } from '../git/git.model.ts';
import { nestOf } from './nesting.model.ts';

/** A row of the tree, as it is drawn: something in a folder, at its depth. */
export interface TreeRow {
	depth: number;
	entry: FileEntry;
	isExpanded: boolean;
	/** Its place among what its folder shows, from 1, and how many that is. */
	position: number;
	siblings: number;
	/** How many files are under it: a file others are nested in. */
	nested?: number;
}

/** What git says of a file, as the tree marks it. */
export type FileMark =
	'added' | 'conflict' | 'deleted' | 'modified' | 'renamed' | 'untracked';

/** Paths with `/` between their parts and none at the end: one spelling of each. */
export const tidyPath = (path: string) => {
	let tidy = path.replaceAll('\\', '/');

	// the root of a drive keeps its slash: `C:/`
	while (tidy.endsWith('/') && !/^(?:[a-z]:)?\/$/iu.test(tidy))
		tidy = tidy.slice(0, -1);

	return tidy;
};

/**
 * The folder something is in.
 *
 * @param path - a path
 *
 * @returns the path of its folder; itself when it has none
 */
export const parentOf = (path: string) => {
	const tidy = tidyPath(path);
	const cut = tidy.lastIndexOf('/');

	if (cut === -1) return tidy;

	// the folder of what is at the root of a drive is that root
	return cut === 0 || tidy[cut - 1] === ':'
		? tidy.slice(0, cut + 1)
		: tidy.slice(0, cut);
};

/**
 * The name of something: the last part of its path.
 *
 * @param path - a path
 *
 * @returns its name
 */
export const nameOf = (path: string) =>
	tidyPath(path).split('/').findLast(Boolean) ?? path;

/**
 * Whether a path says where it is by itself: from a drive, the root or the home
 * folder, and not from wherever something happens to be running.
 *
 * @param path - the path, as written
 *
 * @returns whether it is whole
 */
export const isWholePath = (path: string) =>
	/^(?:[a-z]:[/\\]|\/|~[/\\])\S/iu.test(path.trim());

export const joinPath = (dir: string, name: string) =>
	`${tidyPath(dir).replace(/\/$/u, '')}/${name}`;

/**
 * A path as seen from a folder that holds it.
 *
 * @param root - the folder
 * @param path - a path under it
 *
 * @returns the path from the folder; the whole path when it is not under it
 */
export const relativeTo = (root: string, path: string) => {
	const [base, tidy] = [tidyPath(root).replace(/\/$/u, ''), tidyPath(path)];

	if (tidy.toLowerCase() === base.toLowerCase()) return '';

	return tidy.toLowerCase().startsWith(`${base.toLowerCase()}/`)
		? tidy.slice(base.length + 1)
		: tidy;
};

/**
 * Where the changes of a file are looked at: the folder of its repository, which need
 * not be the one a tree starts at, its path from there, and the side that has them.
 *
 * @param status - what git says of the repository
 * @param path - the whole path of the file
 *
 * @returns what to show
 */
export const changesOf = (
	status: Pick<GitStatus, 'files' | 'root'>,
	path: string,
) => {
	const inner = relativeTo(status.root, path);
	const file = status.files.find(
		(known) => known.path.toLowerCase() === inner.toLowerCase(),
	);

	return {
		dir: status.root,
		originalPath: file?.originalPath ?? null,
		path: file?.path ?? inner,
		// what is only staged has nothing to show on the other side
		source: file && !file.unstaged && file.staged ? 'staged' : 'unstaged',
	} as const;
};

/** A path as the system writes it: with `\` on a drive of Windows. */
export const nativePath = (path: string) =>
	/^[a-z]:/iu.test(path) ? path.replaceAll('/', '\\') : path;

/** The files that are listed under another, and the ones the project leaves out. */
export interface TreeNesting {
	/** The files that go under each one, by its pattern; none when nothing is nested. */
	patterns?: Readonly<Record<string, string>>;
	/** Whether the files under one are in sight. */
	isOpen: (path: string) => boolean;
	/** Whether the project leaves a path out of the list; it shows with the hidden ones. */
	isExcluded?: (path: string) => boolean;
}

/**
 * The rows of a tree: what each open folder holds, under it, and under a file the ones
 * that are nested in it.
 *
 * @param root - the folder the tree starts at
 * @param children - what each folder that was read holds
 * @param expanded - the folders that are open
 * @param showsHidden - whether hidden files are listed
 * @param nesting - the files that go under another, and the ones that are left out
 *
 * @returns the rows, in the order they are drawn
 */
export const flattenTree = (
	root: string,
	children: Readonly<Record<string, readonly FileEntry[]>>,
	expanded: ReadonlySet<string>,
	showsHidden: boolean,
	nesting?: TreeNesting,
): TreeRow[] => {
	const rows: TreeRow[] = [];
	const walk = (dir: string, depth: number) => {
		const listed = (children[dir] ?? []).filter(
			({ hidden, path }) =>
				showsHidden || !(hidden || nesting?.isExcluded?.(path)),
		);
		const nested = nesting?.patterns
			? nestOf(listed, nesting.patterns)
			: new Map<string, FileEntry[]>();
		const under = new Set(
			[...nested.values()].flat().map(({ path }) => path),
		);
		const shown = listed.filter(({ path }) => !under.has(path));

		for (const [index, entry] of shown.entries()) {
			const held = nested.get(entry.path);
			const isExpanded =
				entry.kind === 'dir'
					? expanded.has(entry.path)
					: held !== undefined &&
						nesting?.isOpen(entry.path) === true;

			rows.push({
				depth,
				entry,
				isExpanded,
				position: index + 1,
				siblings: shown.length,
				...(held ? { nested: held.length } : {}),
			});
			if (entry.kind === 'dir' && isExpanded) walk(entry.path, depth + 1);
			else if (held && isExpanded)
				for (const [at, file] of held.entries())
					rows.push({
						depth: depth + 1,
						entry: file,
						isExpanded: false,
						position: at + 1,
						siblings: held.length,
					});
		}
	};

	walk(root, 0);

	return rows;
};

/** What a key does in the tree. */
export type TreeMove =
	| { path: string; type: 'collapse' }
	| { path: string; type: 'expand' }
	| { path: string; type: 'focus' }
	| { type: 'none' };

/**
 * What an arrow key does from a row: the keys of a tree, as people know them. Right
 * opens a folder, then goes into it; left closes it, then goes to its folder.
 *
 * @param rows - the rows of the tree
 * @param path - the row that has the keyboard
 * @param key - the key pressed
 *
 * @returns what to do
 */
export const treeMove = (
	rows: readonly TreeRow[],
	path: string | undefined,
	key: string,
): TreeMove => {
	const index = rows.findIndex(({ entry }) => entry.path === path);
	const focus = (to: number): TreeMove =>
		rows[to]
			? { path: rows[to].entry.path, type: 'focus' }
			: { type: 'none' };

	if (index === -1)
		return key === 'ArrowDown' || key === 'Home'
			? focus(0)
			: { type: 'none' };

	const row = rows[index];

	switch (key) {
		case 'ArrowDown':
			return focus(index + 1);
		case 'ArrowUp':
			return focus(index - 1);
		case 'Home':
			return focus(0);
		case 'End':
			return focus(rows.length - 1);
		case 'ArrowRight':
			if (row.entry.kind !== 'dir' && !row.nested)
				return { type: 'none' };

			return row.isExpanded
				? focus(rows[index + 1]?.depth > row.depth ? index + 1 : -1)
				: { path: row.entry.path, type: 'expand' };
		case 'ArrowLeft': {
			if (row.isExpanded)
				return { path: row.entry.path, type: 'collapse' };

			// the folder it is in: the nearest row above that is less deep
			return focus(
				rows.findLastIndex(
					(other, at) => at < index && other.depth < row.depth,
				),
			);
		}
		default:
			return { type: 'none' };
	}
};

const markOf = (file: GitFile): FileMark => {
	if (file.conflict) return 'conflict';

	const state = file.unstaged ?? file.staged;

	if (state === 'untracked') return 'untracked';
	if (state === 'added') return 'added';
	if (state === 'deleted') return 'deleted';
	if (state === 'renamed') return 'renamed';

	return 'modified';
};

/**
 * What the tree marks: each changed file with what git says of it, and each folder
 * that holds a change.
 *
 * @param root - the root of the repository
 * @param files - the changed files, as paths from the root
 *
 * @returns the mark of each path, by its whole path in lower case
 */
export const gitMarks = (root: string, files: readonly GitFile[]) => {
	const marks = new Map<string, FileMark>();
	const base = tidyPath(root).replace(/\/$/u, '');

	for (const file of files) {
		const path = joinPath(base, file.path.replace(/\/$/u, ''));

		marks.set(path.toLowerCase(), markOf(file));

		// the folders down to it say something changed inside
		for (
			let dir = parentOf(path);
			dir.length > base.length;
			dir = parentOf(dir)
		)
			if (!marks.has(dir.toLowerCase()))
				marks.set(dir.toLowerCase(), 'modified');
	}

	return marks;
};

/** The letters no file name has, here or on the other systems. */
const FORBIDDEN = /["*/:<>?\\|]/u;

/**
 * Whether a name can be given to a file.
 *
 * @param name - the name
 *
 * @returns whether it is one a file can have
 */
export const isFileName = (name: string) =>
	name.trim() !== '' &&
	name !== '.' &&
	name !== '..' &&
	!FORBIDDEN.test(name) &&
	// eslint-disable-next-line unicorn/prefer-code-point
	![...name].some((letter) => letter.charCodeAt(0) < 32);

/** The paths of a folder as they are compared, folded once: they are searched at every key. */
const FOLDED = new WeakMap<readonly string[], string[]>();

/**
 * The files that match what was typed, best first: the name of the file counts more
 * than the folders it is in, and its start more than its middle. Each word is looked
 * for on its own, accents and case aside.
 *
 * @param paths - the paths to look through
 * @param query - what was typed
 * @param limit - how many to give
 *
 * @returns the paths that match
 */
export const findFiles = (
	paths: readonly string[],
	query: string,
	limit: number,
) => {
	const words = searchWords(query.replaceAll('\\', '/'));

	if (words.length === 0) return paths.slice(0, limit);

	const folded = FOLDED.get(paths) ?? paths.map(fold);
	const wanted = words.join(' ');
	const scored: Array<{ path: string; score: number }> = [];

	FOLDED.set(paths, folded);

	for (const [index, whole] of folded.entries()) {
		if (!hasWords(whole, words)) continue;

		const name = whole.slice(whole.lastIndexOf('/') + 1);
		let score = 3;

		if (name === wanted) score = 0;
		else if (name.startsWith(wanted)) score = 1;
		else if (hasWords(name, words)) score = 2;

		scored.push({ path: paths[index], score });
	}

	return scored
		.toSorted(
			(one, other) =>
				one.score - other.score || one.path.length - other.path.length,
		)
		.slice(0, limit)
		.map(({ path }) => path);
};

/** Folders that hold what a tool made: nobody looks for something of theirs there. */
const MADE = new Set([
	'.git',
	'.hg',
	'.next',
	'.svn',
	'.venv',
	'__pycache__',
	'node_modules',
]);

/**
 * The folders that are opened when all of them are asked for.
 *
 * @param entries - what a folder holds
 * @param ignored - what git leaves out, by its path in lower case
 *
 * @returns their paths
 */
export const foldersToOpen = (
	entries: readonly FileEntry[],
	ignored: ReadonlySet<string>,
) =>
	entries
		.filter(
			({ kind, name, path }) =>
				kind === 'dir' &&
				!MADE.has(name.toLowerCase()) &&
				!ignored.has(path.toLowerCase()),
		)
		.map(({ path }) => path);

/** The file manager of the system the app runs on. */
export const fileManager = (): 'finder' | 'other' | 'windows' => {
	if (isApplePlatform()) return 'finder';

	return /win/iu.test(navigator.userAgent) ? 'windows' : 'other';
};
