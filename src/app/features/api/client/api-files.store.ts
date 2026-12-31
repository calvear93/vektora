import { errorWords } from '../../../ipc/error-words.ts';
import { atom } from 'jotai';
import { ipc } from '../../../ipc/ipc.ts';
import { type Pane, isDraft } from '../../workspace/tabs.model.ts';
import { activeTab, type ApiOpen } from './api-tabs.model.ts';

/** A file of requests as the client holds it, whatever is open of it. */
export interface ApiFile {
	/** The text as it is in the file. */
	saved: string;
	status: 'error' | 'loading' | 'ready';
	/** The text as the person has it. */
	text: string;
	error?: string;
	/** Whether the file is longer than what was read of it: it is not changed then. */
	isTruncated?: boolean;
}

export type ApiFiles = Readonly<Partial<Record<string, ApiFile>>>;

/** The files of requests that are open, by their paths. */
export const apiFilesAtom = atom<ApiFiles>({});

const reason = errorWords;

/**
 * Whether a file has changes that are not saved.
 *
 * @param file - the file, as the client holds it
 *
 * @returns whether it has
 */
export const isChanged = (file: ApiFile | undefined) =>
	file !== undefined && file.text !== file.saved;

/**
 * Reads a file of requests, and gives it as it is held. What the person changed and
 * did not save is kept: the file is not read over it.
 */
export const loadApiFileAtom = atom(null, async (get, set, path: string) => {
	const put = (file: ApiFile) => {
		set(apiFilesAtom, (files) => ({ ...files, [path]: file }));

		return file;
	};
	const held = get(apiFilesAtom)[path];

	// a draft is in no file: what it holds is all there is of it
	if (isDraft(path))
		return held ?? put({ saved: '', status: 'ready', text: '' });
	if (held && isChanged(held)) return held;
	if (!held) put({ saved: '', status: 'loading', text: '' });

	try {
		const { binary, text, truncated } = await ipc().files.read(path);
		const now = get(apiFilesAtom)[path];

		// the person started typing meanwhile
		if (now && isChanged(now)) return now;
		if (now?.status === 'ready' && now.saved === text) return now;
		if (binary) throw new Error('binary');

		return put({
			isTruncated: truncated || undefined,
			saved: text,
			status: 'ready',
			text,
		});
	} catch (error) {
		return put({
			error: reason(error),
			saved: '',
			status: 'error',
			text: '',
		});
	}
});

const folderOf = (path: string) =>
	path.replace(/[/\\][^/\\]*$/u, '') || undefined;

/**
 * What changes of the pane of the client when what is open in it does: the file on show
 * is its document, so that what follows a pane (the tree, Git, the title) follows it.
 *
 * @param pane - the pane
 * @param open - what is open now
 * @param files - the files, as they are held
 *
 * @returns the change of the pane
 */
export const paneChange = (
	pane: Pick<Pane, 'cwd'>,
	open: ApiOpen,
	files: ApiFiles,
): Pick<Pane, 'api' | 'cwd' | 'document' | 'isDirty'> => {
	const tab = activeTab(open);
	const path = tab?.path;

	// what is run may be a folder: it is where the pane is
	if (tab?.kind === 'run' && path)
		return {
			api: open,
			cwd: path.endsWith('.http') ? folderOf(path) : path,
			document: undefined,
			isDirty: open.tabs.some((one) => isChanged(files[one.path])),
		};

	return {
		api: open,
		document: path ? { isPreview: false, path } : undefined,
		isDirty: open.tabs.some((tab) => isChanged(files[tab.path])),
		cwd: path && !isDraft(path) ? (folderOf(path) ?? pane.cwd) : pane.cwd,
	};
};
