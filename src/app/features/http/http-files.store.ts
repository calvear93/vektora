import { atom } from 'jotai';
import { ipc } from '../../ipc/ipc.ts';
import { joinPath, tidyPath } from '../files/files.model.ts';
import { pinnedRootAtom } from '../files/files.store.ts';
import { gitDirAtom } from '../git/git.store.ts';
import { parseHttpFile } from '../viewers/http/http.model.ts';
import { viewOf } from '../viewers/language.model.ts';

/** A request of a file, as the lists name it. */
export interface ListedRequest {
	/** The line it is on, from one. */
	line: number;
	method: string;
	name: string;
	url: string;
}

/** A `.http` file under the folder on show. */
export interface ListedFile {
	/** Its path from that folder. */
	name: string;
	path: string;
	requests: ListedRequest[];
}

/** How many files are read at once: the ones before are on show while the rest come. */
const AT_ONCE = 40;

/** The folder whose requests are listed: the one the tree of files is at. */
export const httpDirAtom = atom(
	(get) => get(pinnedRootAtom) ?? get(gitDirAtom),
);

/** The files of requests of the folder on show; nothing before they were looked for. */
export const httpFilesAtom = atom<ListedFile[] | null>(null);

/** The folder the names of the files start from. */
export const httpRootAtom = atom('');

/**
 * What a file of requests has, as the lists tell it.
 *
 * @param text - the text of the file
 *
 * @returns its requests
 */
export const listedIn = (text: string): ListedRequest[] =>
	parseHttpFile(text).requests.map(({ line, method, name, url }) => ({
		line,
		method,
		name,
		url,
	}));

const readFile = async (
	root: string,
	name: string,
): Promise<ListedFile | null> => {
	const path = joinPath(root, name);

	try {
		const { text } = await ipc().files.read(path);

		return { name, path, requests: listedIn(text) };
	} catch {
		// one that went away meanwhile
		return null;
	}
};

/** The last time they were looked for: what an older one finds is of no use. */
const turnAtom = atom(0);

/** Looks for the files of requests under the folder of the pane on show. */
export const loadHttpFilesAtom = atom(null, async (get, set) => {
	const dir = get(httpDirAtom);
	const turn = get(turnAtom) + 1;

	set(turnAtom, turn);
	if (!dir) return void set(httpFilesAtom, []);

	try {
		const root = tidyPath(await ipc().files.root(dir));
		const names = (await ipc().files.walk(root))
			.filter((name) => viewOf(name) === 'http')
			.toSorted((a, b) => a.localeCompare(b));
		const isSame = root === get(httpRootAtom);
		const files: ListedFile[] = [];

		if (get(turnAtom) !== turn) return;

		set(httpRootAtom, root);

		for (let from = 0; from < names.length; from += AT_ONCE) {
			const read = await Promise.all(
				names
					.slice(from, from + AT_ONCE)
					.map((name) => readFile(root, name)),
			);

			if (get(turnAtom) !== turn) return;

			files.push(...read.filter((file) => file !== null));
			// a list that is read again stays whole meanwhile
			if (!isSame) set(httpFilesAtom, [...files]);
		}

		set(httpFilesAtom, files);
	} catch {
		if (get(turnAtom) === turn) set(httpFilesAtom, []);
	}
});
