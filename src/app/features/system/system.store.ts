import { atom } from 'jotai';
import { type AppRequest, type Harness } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { harnessesAtom, startAgentAtom } from '../agents/agents.store.ts';
import { showItemAtom } from '../../layout/layout.store.ts';
import { pinnedRootAtom } from '../files/files.store.ts';
import { openFolderAtom } from '../home/home.store.ts';
import { runsOpenAtom } from '../tasks/tasks.store.ts';
import {
	openDocumentAtom,
	openTerminalAtom,
} from '../workspace/workspace.store.ts';

/** The most files opened from one drop: a whole folder of them is a mistake. */
export const DROPPED_FILES = 8;

/**
 * What to open of what was dropped: the first folder, as the project, or else the
 * files, up to a few.
 *
 * @param dropped - each path, with what it is
 *
 * @returns the folder to open, or the files
 */
export const droppedToOpen = (
	dropped: ReadonlyArray<{ kind: string; path: string }>,
): { files: string[]; folder?: string } => {
	const folder = dropped.find(({ kind }) => kind === 'folder')?.path;

	return {
		folder,
		files: folder
			? []
			: dropped
					.filter(({ kind }) => kind === 'file')
					.slice(0, DROPPED_FILES)
					.map(({ path }) => path),
	};
};

/**
 * Opens what was dropped on the window from the file manager of the system, and
 * says whether there was something to open.
 */
export const openDroppedAtom = atom(
	null,
	async (_get, set, paths: readonly string[]) => {
		const dropped = await Promise.all(
			paths.slice(0, DROPPED_FILES * 2).map(async (path) => ({
				path,
				kind: await ipc()
					.dropKind(path)
					.catch(() => 'none'),
			})),
		);
		const { files, folder } = droppedToOpen(dropped);

		if (folder) set(openFolderAtom, folder);

		for (const path of files) set(openDocumentAtom, { path });

		// false when nothing of it can be opened: a folder of the network,
		// something that is gone
		return Boolean(folder) || files.length > 0;
	},
);

/** Does what the app was asked from outside the window: the tray, a folder given. */
export const doRequestAtom = atom(
	null,
	async (get, set, request: AppRequest) => {
		if (request.kind === 'folder') set(openFolderAtom, request.path);
		// a file is opened beside what is there, and its folder is seen in the files,
		// which follow the document on show
		if (request.kind === 'file') {
			set(pinnedRootAtom, null);
			set(showItemAtom, 'files');
			set(openDocumentAtom, { path: request.path });
		}
		if (request.kind === 'terminal') set(openTerminalAtom);
		if (request.kind === 'runs') set(runsOpenAtom, true);

		if (request.kind === 'agent') {
			// asked before the list of harnesses was read: it is read for this
			const harnesses: Harness[] =
				get(harnessesAtom) ??
				(await ipc()
					.harnessList()
					.catch(() => []));
			const harness = harnesses.find(
				({ id }) => id === request.harnessId,
			);

			if (harness) await set(startAgentAtom, { harness });
		}
	},
);

/** Takes what the app was asked, and does each thing once. */
export const takeRequestsAtom = atom(null, async (_get, set) => {
	const requests = await ipc()
		.requests.take()
		.catch(() => []);

	for (const request of requests) await set(doRequestAtom, request);
});
