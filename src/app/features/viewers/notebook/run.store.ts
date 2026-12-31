import { atom, type Getter, type Setter } from 'jotai';
import { type KernelFault, type KernelOutput } from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { parentOf } from '../../files/files.model.ts';
import { isDraft } from '../../workspace/tabs.model.ts';
import { workspaceAtom } from '../../workspace/workspace.store.ts';
import { documentsAtom } from '../documents.store.ts';
import { endNotebook, noteRunning } from './kernel.registry.ts';
import { type JsonObject } from './notebook.json.ts';
import {
	cellLanguage,
	kindOf,
	NotebookError,
	outputsOf,
	partMagic,
	setOutputs,
	sourceOf,
} from './notebook.model.ts';
import { editNotebookAtom, notebooksAtom } from './notebook.store.ts';
import {
	addGiven,
	asKept,
	type Given,
	NOTHING_GIVEN,
	runnerOf,
} from './run.model.ts';

/** What runs in the notebook of a pane. */
export interface NotebookRun {
	/** How many cells have run since its program started. */
	count: number;
	/** What the cell that runs has given; it is of the notebook once it ends. */
	outputs: readonly JsonObject[];
	/** The cells that wait for their turn. */
	queue: readonly string[];
	/** The cell that runs. */
	current?: string;
	/** Why the last one did not run. */
	fault?: KernelFault;
	/** The last cell that gave more than what is taken. */
	cut?: string;
	/** Whether it was asked to stop: asked again, its program is ended. */
	isStopping?: boolean;
}

const IDLE: NotebookRun = { count: 0, outputs: [], queue: [] };

const allRunsAtom = atom<Readonly<Partial<Record<string, NotebookRun>>>>({});

/** What runs in the notebook of each pane. */
export const notebookRunsAtom = atom((get) => get(allRunsAtom));

const runOf = (get: Getter, paneId: string) => get(allRunsAtom)[paneId] ?? IDLE;

const change = (
	get: Getter,
	set: Setter,
	paneId: string,
	more: Partial<NotebookRun>,
) => {
	const documents = get(documentsAtom);

	set(allRunsAtom, (all) => ({
		// the panes that are gone leave nothing behind
		...Object.fromEntries(
			Object.entries(all).filter(([id]) => id in documents),
		),
		[paneId]: { ...(all[paneId] ?? IDLE), ...more },
	}));
};

/** Why a cell did not run, as the core says it. */
const faultOf = (error: unknown): KernelFault =>
	typeof error === 'object' && error !== null && 'kind' in error
		? (error as KernelFault)
		: {
				detail: error instanceof Error ? error.message : String(error),
				kind: 'start',
			};

/** The folder a notebook runs in: its own, or the one it was started from. */
const folderOf = (get: Getter, paneId: string, path: string) =>
	isDraft(path)
		? (get(workspaceAtom)
				.tabs.flatMap(({ panes }) => panes)
				.find(({ id }) => id === paneId)?.cwd ?? '')
		: parentOf(path);

/** Runs one cell. Gives whether the ones after it may run. */
const runCell = async (
	get: Getter,
	set: Setter,
	paneId: string,
	key: string,
) => {
	const notebook = get(notebooksAtom)[paneId];
	const path = get(documentsAtom)[paneId]?.path;

	if (!notebook || notebook instanceof NotebookError || !path) return false;

	const at = notebook.cells.findIndex((cell) => cell.key === key);
	const cell = notebook.cells[at];
	const runner = cell && runnerOf(cellLanguage(notebook, cell));

	// it is gone, or is a text by now
	if (!cell || kindOf(cell) !== 'code' || !runner) return true;

	const { code, magic } = partMagic(sourceOf(cell));

	if (!code.trim()) return true;

	const count = runOf(get, paneId).count + 1;
	let given: Given = NOTHING_GIVEN;
	let isDone = false;

	const keep = (outputs: readonly JsonObject[]) =>
		set(editNotebookAtom, {
			isGiven: true,
			paneId,
			edit: (now) => setOutputs(now, key, asKept(outputs), count),
		});
	const take = (messages: KernelOutput[]) => {
		if (!isDone) {
			given = addGiven(given, messages, count);
			change(get, set, paneId, { outputs: given.outputs });

			return;
		}

		// what comes once the cell is done, as from a timer, is still of it
		const now = get(notebooksAtom)[paneId];
		const own =
			now instanceof NotebookError
				? undefined
				: now?.cells.find((other) => other.key === key);

		if (own)
			keep(
				addGiven({ ...given, outputs: outputsOf(own) }, messages, count)
					.outputs,
			);
	};

	change(get, set, paneId, {
		count,
		current: key,
		cut: undefined,
		fault: undefined,
		outputs: [],
	});

	try {
		const { isCut, ok } = await ipc().kernels.run(
			{
				...runner,
				// the line of Jupyter is not run, and still counts as a line
				code: magic ? `\n${code}` : code,
				folder: folderOf(get, paneId, path),
				id: paneId,
				name: `cell-${at + 1}`,
			},
			take,
		);

		if (isCut) change(get, set, paneId, { cut: key });
		isDone = true;
		keep(given.outputs);

		return ok;
	} catch (error) {
		const fault = faultOf(error);

		isDone = true;
		// what it gave until then is kept; one that never started leaves what there was
		if (fault.kind === 'ended') keep(given.outputs);
		change(get, set, paneId, {
			count: 0,
			// it ended because it was asked to
			fault: runOf(get, paneId).isStopping ? undefined : fault,
		});

		return false;
	}
};

/** Runs some cells of a notebook, one after another. One that fails stops the rest. */
export const runCellsAtom = atom(
	null,
	async (get, set, paneId: string, keys: readonly string[]) => {
		const before = runOf(get, paneId);

		change(get, set, paneId, {
			queue: [
				...before.queue,
				...keys.filter(
					(key) =>
						!before.queue.includes(key) && key !== before.current,
				),
			],
		});

		// the ones that run take these when their turn comes
		if (before.current !== undefined || before.queue.length > 0) return;

		noteRunning(paneId, true);

		try {
			for (;;) {
				const [key, ...queue] = runOf(get, paneId).queue;

				if (key === undefined) break;

				change(get, set, paneId, { current: key, queue });

				if (!(await runCell(get, set, paneId, key)))
					change(get, set, paneId, { queue: [] });
			}
		} finally {
			noteRunning(paneId, false);
			change(get, set, paneId, {
				current: undefined,
				isStopping: false,
				outputs: [],
				queue: [],
			});
		}
	},
);

/**
 * Stops the cell that runs, and the ones that wait. Asked again before it stops, its
 * program is ended: what the cells left in it is lost.
 */
export const stopNotebookAtom = atom(null, async (get, set, paneId: string) => {
	const { current, isStopping } = runOf(get, paneId);

	if (current === undefined) return;

	change(get, set, paneId, { isStopping: true, queue: [] });

	if (isStopping) await endNotebook(paneId);
	else
		await ipc()
			.kernels.stop(paneId)
			.catch(() => undefined);
});

/** Ends the program of a notebook: the next cell starts with nothing left by another. */
export const restartNotebookAtom = atom(
	null,
	async (get, set, paneId: string) => {
		change(get, set, paneId, {
			count: 0,
			fault: undefined,
			queue: [],
			...(runOf(get, paneId).current !== undefined && {
				isStopping: true,
			}),
		});
		await endNotebook(paneId);
	},
);
