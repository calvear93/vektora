import { type FolderStart } from '../../ipc/ipc.model.ts';
import { folderKey } from './folder-look.model.ts';

/** What a folder with nothing kept says. */
export const NO_FOLDER_START: FolderStart = {
	account: '',
	effort: '',
	model: '',
	shell: '',
};

type Starts = Readonly<Record<string, FolderStart>>;

/**
 * What is kept by folder, for one of them, however its path is written.
 *
 * @param kept - what is kept, by its folder
 * @param path - the folder
 *
 * @returns the name it is kept under; nothing when nothing is
 */
export const keyOfFolder = (
	kept: Readonly<Record<string, unknown>>,
	path: string,
) => Object.keys(kept).find((key) => folderKey(key) === folderKey(path));

/**
 * What the agents and the terminals opened in a folder start with.
 *
 * @param starts - what is kept of each folder
 * @param path - the folder
 *
 * @returns what is kept of it; what it does not say is empty
 */
export const startOfFolder = (
	starts: Starts,
	path: string | undefined,
): FolderStart => {
	const key = path ? keyOfFolder(starts, path) : undefined;

	return key === undefined
		? NO_FOLDER_START
		: { ...NO_FOLDER_START, ...starts[key] };
};

/**
 * Keeps what a folder starts with. One that says nothing any more is not kept.
 *
 * @param starts - what is kept of each folder
 * @param path - the folder
 * @param change - what changes
 *
 * @returns what to keep
 */
export const keepStart = (
	starts: Starts,
	path: string,
	change: Partial<FolderStart>,
): Record<string, FolderStart> => {
	const next = { ...startOfFolder(starts, path), ...change };
	const others = Object.fromEntries(
		Object.entries(starts).filter(
			([key]) => folderKey(key) !== folderKey(path),
		),
	);

	return Object.values(next).some(Boolean)
		? { ...others, [path]: next }
		: others;
};
