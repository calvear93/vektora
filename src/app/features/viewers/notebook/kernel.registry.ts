import { ipc } from '../../../ipc/ipc.ts';

/*
 * The programs of the notebooks, for what closes a pane: it knows nothing of cells, and
 * the store of the cells knows of the workspace.
 */

const running = new Set<string>();

/**
 * The panes whose notebook has a cell running.
 *
 * @returns their ids
 */
export const runningNotebooks = (): ReadonlySet<string> => running;

/**
 * Notes whether a notebook has a cell running.
 *
 * @param paneId - its pane
 * @param isRunning - whether it has
 */
export const noteRunning = (paneId: string, isRunning: boolean) => {
	if (isRunning) running.add(paneId);
	else running.delete(paneId);
};

/**
 * Ends the program of a notebook, if it has one.
 *
 * @param paneId - its pane
 *
 * @returns once it ended
 */
export const endNotebook = (paneId: string) =>
	ipc()
		.kernels.end(paneId)
		.catch(() => undefined);

/**
 * Ends the kernel of a pane that shows a notebook, whatever the case its name is
 * written in; nothing for a pane of anything else.
 *
 * @param pane - the pane that closes, or leaves this window
 * @param pane.document - the file it shows
 * @param pane.document.path - its path
 * @param pane.id - what its kernel is kept by
 */
export const endNotebookOf = (pane: {
	document?: { path: string };
	id: string;
}) => {
	if (pane.document?.path.toLowerCase().endsWith('.ipynb'))
		void endNotebook(pane.id);
};
