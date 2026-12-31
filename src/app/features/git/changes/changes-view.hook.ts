import { atom, useAtom, useAtomValue } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { type ChangeRow, treeRows } from './change-tree.model.ts';

/** Whether the changed files are shown in their folders, as a tree. */
export const changesTreeAtom = atomWithStorage(
	'vektora.git.folders',
	false,
	undefined,
	{ getOnInit: true },
);

/** The folders that are closed, by the list they are in. They last while the app runs. */
const closedAtom = atom<Readonly<Record<string, ReadonlySet<string>>>>({});

const NONE: ReadonlySet<string> = new Set();

/**
 * The rows of a list of changed files: as a tree or one after the other, as the person
 * wants them everywhere.
 *
 * @param list - what tells this list from the others
 * @param files - its files
 *
 * @returns the rows, whether they are a tree, and what opens or closes a folder
 */
export const useChangeRows = <File extends { path: string }>(
	list: string,
	files: readonly File[],
) => {
	const isTree = useAtomValue(changesTreeAtom);
	const [all, setAll] = useAtom(closedAtom);
	const closed = all[list] ?? NONE;
	const rows: Array<ChangeRow<File>> = isTree
		? treeRows(files, closed)
		: files.map((file) => ({ depth: 0, file }));

	return {
		isTree,
		rows,
		toggle: (path: string, isOpen: boolean) => {
			const next = new Set(closed);

			if (isOpen) next.delete(path);
			else next.add(path);

			setAll({ ...all, [list]: next });
		},
	};
};
