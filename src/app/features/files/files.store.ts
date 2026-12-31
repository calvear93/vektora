import { errorWords } from '../../ipc/error-words.ts';
import { atom, type Getter, type Setter } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { type FileEntry, type ProjectSettings } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { configAtom } from '../../store/config.store.ts';
import { readGitStatus } from '../git/git-status.ts';
import { activePaneAtom, workspaceAtom } from '../workspace/workspace.store.ts';
import { holds, placeOf } from './files-place.model.ts';
import {
	type FolderTrail,
	goInto,
	NO_FOLDERS,
	placeAt,
} from './files-trail.model.ts';
import {
	type FileMark,
	foldersToOpen,
	gitMarks,
	parentOf,
	tidyPath,
} from './files.model.ts';

/** How many trees are kept as they were left, for going back to them. */
const TREES_KEPT = 12;

/**
 * The folder the tree was told to stay at; none while it follows the tab. It is of
 * this run: one that stayed from another day would be told nowhere.
 */
export const pinnedRootAtom = atom<string | null>(null);

/** Whether hidden files are listed; remembered. */
export const showsHiddenAtom = atomWithStorage('vektora.files-hidden', false);

/** Whether the tree starts at the repository of the folder; remembered. */
export const fromRepositoryAtom = atomWithStorage(
	'vektora.files-repository',
	false,
);

export interface FilesView {
	/** What each folder that was read holds. */
	children: Record<string, FileEntry[]>;
	/** What git says of each path, by the path in lower case. */
	marks: Map<string, FileMark>;
	/** The folder the tree starts at. */
	root: string;
	error?: string;
	/** What the project says of its list of files, in its `.vscode` folder. */
	project?: ProjectSettings | null;
}

/** How much is opened at once, files and folders: past it, a tree is no help. */
const EXPANDED_MAX = 2000;

/** How many folders are read at the same time. */
const READ_AT_ONCE = 24;

/** Where the tree is, and why it is there. */
export interface FilesPlace {
	/** The folder; none before any tab had one. */
	dir: string | undefined;
	/** The tab on show has no folder: this is the one of before. */
	isKept: boolean;
}

/** The last folder a tab had: what is on show while one has none. */
const lastDirAtom = atom<string | undefined>(undefined);

/** Writes down the folder of the tab on show, for one that has none. */
export const keepDirAtom = atom(null, (_get, set, dir: string) => {
	set(lastDirAtom, dir);
});

/** The tree each file was opened from, by its path in lower case. */
const treeOfFileAtom = atom<ReadonlyMap<string, string>>(new Map());

/** Writes down the tree a file is opened from: it stays as it is with that file on show. */
export const openedFromTreeAtom = atom(
	null,
	(_get, set, { path, root }: { path: string; root: string }) =>
		set(treeOfFileAtom, (held) =>
			new Map(held).set(tidyPath(path).toLowerCase(), root),
		),
);

/** The folder of the tab on show; none for one that is in no folder. */
const tabDirAtom = atom((get) => {
	const pane = get(activePaneAtom);
	const place = placeOf(
		get(workspaceAtom).tabs,
		pane,
		(flowId) =>
			get(configAtom)?.flows.find(({ id }) => id === flowId)?.folder,
	);
	const path = pane?.document?.path;

	if (!path || tidyPath(place ?? '') !== parentOf(tidyPath(path)))
		return place;

	const root = get(treeOfFileAtom).get(tidyPath(path).toLowerCase());

	// a file that goes with its own folder would move the tree it was just pressed in
	return root && holds(root, path) ? root : place;
});

/** The folder the tree follows: the pinned one, or the one of the tab on show. */
export const filesPlaceAtom = atom((get): FilesPlace => {
	const dir = get(pinnedRootAtom) ?? get(tabDirAtom);

	return dir
		? { dir, isKept: false }
		: { dir: get(lastDirAtom), isKept: true };
});

/** The folder whose files are on show. */
export const filesDirAtom = atom((get) => get(filesPlaceAtom).dir);

/** The trees that were read, by where they start: going back to one shows it at once. */
const treesAtom = atom<ReadonlyMap<string, FilesView>>(new Map());

/** What a tree is kept by: its folder, and whether it is asked for its repository. */
const treeKeyAtom = atom((get) => {
	const dir = get(filesDirAtom);
	const isWhole = get(pinnedRootAtom) === null && get(fromRepositoryAtom);

	return dir && `${isWhole ? '^' : ''}${tidyPath(dir).toLowerCase()}`;
});

/** The tree on show; nothing before it was read. */
export const filesViewAtom = atom((get) => {
	const key = get(treeKeyAtom);

	return (key && get(treesAtom).get(key)) || null;
});

/** Keeps a tree, and forgets the ones that were left long ago. */
const keepTree = (get: Getter, set: Setter, key: string, view: FilesView) => {
	const others = [...get(treesAtom)].filter(([other]) => other !== key);

	set(
		treesAtom,
		new Map([...others.slice(1 - TREES_KEPT), [key, view] as const]),
	);
};

/** The folders that are open, of every tree. */
export const expandedAtom = atom<ReadonlySet<string>>(new Set<string>());

/** The row that has the keyboard. */
export const focusedPathAtom = atom<string | undefined>(undefined);

const reason = errorWords;

const readMarks = async (root: string) => {
	try {
		const status = await readGitStatus(root, { maxAge: 1000 });

		// a repository that is not trusted is not asked anything: no marks
		return !status || status.untrusted.length > 0
			? new Map<string, FileMark>()
			: gitMarks(status.root, status.files);
	} catch {
		return new Map<string, FileMark>();
	}
};

/** Which reading of each tree is the last one that was asked for. */
const refreshTurns = new Map<string, number>();

/**
 * Reads the tree again: its folder (the pinned one, or the one of the tab on show),
 * every folder of it that is open, and what git says. What did not change is left as
 * it is, so that nothing is drawn again for it.
 */
export const refreshFilesAtom = atom(null, async (get, set) => {
	const key = get(treeKeyAtom);
	const dir = get(filesDirAtom);

	if (!dir || !key) return;

	// several readings of a tree may be on their way: the last one asked is the one
	// that stays, whichever answers last
	const turn = (refreshTurns.get(key) ?? 0) + 1;
	const isLast = () => refreshTurns.get(key) === turn;

	refreshTurns.set(key, turn);

	try {
		const root = tidyPath(
			key.startsWith('^') ? await ipc().files.root(dir) : dir,
		);
		const open = [
			root,
			...[...get(expandedAtom)].filter(
				(folder) => folder !== root && holds(root, folder),
			),
		];
		const [project, marks, ...lists] = await Promise.all([
			// a project without settings of its own is a usual one
			ipc()
				.files.vscode(root)
				.catch(() => null),
			readMarks(root),
			...open.map((folder) =>
				ipc()
					.files.list(folder)
					// a folder that is gone is closed, not an error of the tree
					.catch((error: unknown) => {
						if (folder === root) throw error;

						return null;
					}),
			),
		]);

		const children: Record<string, FileEntry[]> = {};

		for (const [index, folder] of open.entries())
			if (lists[index]) children[folder] = lists[index];

		if (!isLast()) return;

		const shown = get(treesAtom).get(key);

		// a folder opened while this was read was not asked about: what it was read
		// to hold stays, or it would be open and empty
		if (shown?.root === root)
			for (const folder of get(expandedAtom))
				if (!open.includes(folder) && shown.children[folder])
					children[folder] = shown.children[folder];

		const next: FilesView = { children, marks, project, root };
		const print = (view: FilesView | undefined) =>
			JSON.stringify([
				view?.root,
				view?.children,
				view?.error,
				view?.project ?? null,
			]) + JSON.stringify([...(view?.marks ?? [])]);

		if (print(shown) !== print(next)) keepTree(get, set, key, next);
	} catch (error) {
		if (!isLast()) return;

		keepTree(get, set, key, {
			children: {},
			error: reason(error),
			marks: new Map(),
			root: tidyPath(dir),
		});
	}
});

/** Writes what some folders of the tree on show hold. */
const addListsAtom = atom(
	null,
	(get, set, lists: Record<string, FileEntry[]>) => {
		const key = get(treeKeyAtom);
		const view = get(filesViewAtom);

		if (key && view)
			keepTree(get, set, key, {
				...view,
				children: { ...view.children, ...lists },
			});
	},
);

const listOf = (path: string) =>
	ipc()
		.files.list(path)
		.catch(() => []);

/** The folders that were gone to by hand. */
export const folderTrailAtom = atom<FolderTrail>(NO_FOLDERS);

/** The last folders the tree was at; remembered. */
export const recentDirsAtom = atomWithStorage<string[]>(
	'vektora.files-recent',
	[],
);

/** Has the tree at a folder: following the tab, when it is the one of the tab. */
const showDir = (get: Getter, set: Setter, dir: string) => {
	const own = get(tabDirAtom);
	const isOwn =
		own !== undefined &&
		tidyPath(own).toLowerCase() === tidyPath(dir).toLowerCase();

	set(pinnedRootAtom, isOwn ? null : dir);
	set(recentDirsAtom, (dirs) =>
		[dir, ...dirs.filter((other) => other !== dir)].slice(0, 8),
	);
};

/** Whether the tree that comes next takes the keyboard: the one before had it. */
export const treeTakesFocusAtom = atom(false);

/** Goes to a folder, which stays: the way back is remembered. */
export const goToDirAtom = atom(null, (get, set, dir: string) => {
	const from = get(filesViewAtom)?.root ?? get(filesDirAtom);

	set(folderTrailAtom, goInto(get(folderTrailAtom), from, dir));
	showDir(get, set, tidyPath(dir));
});

/** Goes back, or on, along the folders that were gone to. */
export const stepDirAtom = atom(null, (get, set, by: -1 | 1) => {
	const trail = get(folderTrailAtom);
	const from = get(filesViewAtom)?.root ?? get(filesDirAtom);
	const at = placeAt(trail, from, by);

	if (at === undefined) return;

	set(folderTrailAtom, { at, dirs: trail.dirs });
	showDir(get, set, trail.dirs[at]);
});

/** Goes to the folder of the tab, and follows it from then on. */
export const goHomeAtom = atom(null, (get, set) => {
	const own = get(tabDirAtom);
	const from = get(filesViewAtom)?.root ?? get(filesDirAtom);

	if (own) set(folderTrailAtom, goInto(get(folderTrailAtom), from, own));
	set(pinnedRootAtom, null);
});

/** Which folders are being opened, all that they hold: none, once it is done. */
export const isExpandingAtom = atom(false);

/** What stops the opening that goes on. */
let expanding = 0;

/** Stops opening folders: the ones that were opened stay. */
export const stopExpandingAtom = atom(null, (_get, set) => {
	expanding += 1;
	set(isExpandingAtom, false);
});

/** Closes every folder under one, and that one too when it is not where the tree starts. */
export const collapseAllAtom = atom(null, (get, set, under: string) => {
	const root = get(filesViewAtom)?.root;

	set(stopExpandingAtom);
	set(
		expandedAtom,
		new Set(
			[...get(expandedAtom)].filter(
				(dir) => dir === root || !holds(under, dir),
			),
		),
	);
});

/**
 * Opens every folder under one, level by level. What tools make and what git leaves out
 * stay closed, and it stops once there is too much to look at.
 *
 * @returns whether something was left closed for being too much
 */
export const expandAllAtom = atom(
	null,
	async (get, set, under: string): Promise<boolean> => {
		const root = get(filesViewAtom)?.root;
		const turn = (expanding += 1);
		const isStopped = () =>
			turn !== expanding || get(filesViewAtom)?.root !== root;

		set(isExpandingAtom, true);

		try {
			const ignored = new Set(
				(
					await ipc()
						.files.ignored(under)
						.catch(() => [])
				).map((path) => tidyPath(path).toLowerCase()),
			);
			let level = [under];
			let count = 0;

			while (level.length > 0) {
				const next: string[] = [];

				for (let at = 0; at < level.length; at += READ_AT_ONCE) {
					const dirs = level.slice(at, at + READ_AT_ONCE);
					const lists = await Promise.all(dirs.map(listOf));

					if (isStopped()) return false;

					count += lists.reduce((sum, list) => sum + list.length, 0);
					set(
						addListsAtom,
						Object.fromEntries(
							dirs.map((dir, index) => [dir, lists[index]]),
						),
					);
					set(expandedAtom, new Set([...get(expandedAtom), ...dirs]));
					next.push(...foldersToOpen(lists.flat(), ignored));

					if (count >= EXPANDED_MAX)
						return (
							next.length > 0 || at + READ_AT_ONCE < level.length
						);
				}

				level = next;
			}

			return false;
		} finally {
			if (turn === expanding) set(isExpandingAtom, false);
		}
	},
);

/**
 * The files whose nest is not as it starts: opened where the nests start closed, closed
 * where they start in sight.
 */
export const nestTurnedAtom = atom<ReadonlySet<string>>(new Set<string>());

/** Opens or closes the files that are under one. */
export const toggleNestAtom = atom(null, (get, set, path: string) => {
	const turned = new Set(get(nestTurnedAtom));

	if (!turned.delete(path)) turned.add(path);

	set(nestTurnedAtom, turned);
});

/** Opens a folder of the tree, reading what it holds; closes it when it is open. */
export const toggleFolderAtom = atom(
	null,
	async (get, set, { isOpen, path }: { path: string; isOpen?: boolean }) => {
		const expanded = new Set(get(expandedAtom));
		const opens = isOpen ?? !expanded.has(path);

		if (opens) expanded.add(path);
		else expanded.delete(path);

		set(expandedAtom, expanded);
		if (opens) set(addListsAtom, { [path]: await listOf(path) });
	},
);

/**
 * Opens the folders a file is in, down to it.
 *
 * @returns whether the file is in the tree now
 */
export const revealFileAtom = atom(
	null,
	async (get, set, path: string): Promise<boolean> => {
		const root = get(filesViewAtom)?.root;
		const file = tidyPath(path);

		if (!root || !holds(root, file) || holds(file, root)) return false;

		const folders: string[] = [];

		for (
			let folder = parentOf(file);
			folder.length > root.length;
			folder = parentOf(folder)
		)
			folders.push(folder);

		const closed = folders.filter(
			(folder) => !get(expandedAtom).has(folder),
		);

		if (closed.length === 0) return true;

		const lists = await Promise.all(closed.map(listOf));

		// the person went to another tree meanwhile
		if (get(filesViewAtom)?.root !== root) return false;

		set(expandedAtom, new Set([...get(expandedAtom), ...closed]));
		set(
			addListsAtom,
			Object.fromEntries(closed.map((folder, at) => [folder, lists[at]])),
		);

		return true;
	},
);
