import { atom, type Getter } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { changeDocumentAtom, documentsAtom } from '../documents.store.ts';
import { viewOf } from '../language.model.ts';
import {
	type Notebook,
	NotebookError,
	readNotebook,
	writeNotebook,
} from './notebook.model.ts';
import {
	codeMark,
	isNotebookTrusted,
	type TrustedNotebooks,
} from './run.model.ts';

/** How many changes can be undone. */
const STEPS = 100;

/** A notebook as a pane has it: what its text says, and the way it came to be. */
interface HeldNotebook {
	future: readonly Notebook[];
	notebook: Notebook;
	past: readonly Notebook[];
	/** The text it was read from, or written to: another one is another notebook. */
	text: string;
	/** What is being typed: the changes of one cell in a row are undone as one. */
	burst?: string;
}

const heldAtom = atom<Readonly<Partial<Record<string, HeldNotebook>>>>({});

/** What was read of each pane: a text is read once, and its cells keep their keys. */
let reads = new Map<string, { read: Notebook | NotebookError; text: string }>();

const tryRead = (text: string) => {
	try {
		return readNotebook(text);
	} catch (error) {
		return error instanceof NotebookError
			? error
			: new NotebookError('invalid');
	}
};

/** The notebook each pane shows, or why its text is not one. */
export const notebooksAtom = atom((get) => {
	const held = get(heldAtom);
	const next: typeof reads = new Map();

	for (const [paneId, { path, status, text }] of Object.entries(
		get(documentsAtom),
	)) {
		if (status !== 'ready' || viewOf(path) !== 'notebook') continue;

		const own = held[paneId];
		const before = reads.get(paneId);

		next.set(
			paneId,
			own?.text === text
				? { read: own.notebook, text }
				: before?.text === text
					? before
					: { read: tryRead(text), text },
		);
	}

	reads = next;

	return Object.fromEntries(
		[...next].map(([paneId, { read }]) => [paneId, read]),
	) as Readonly<Partial<Record<string, Notebook | NotebookError>>>;
});

/** What the notebook of a pane was, and what it was before: nothing to undo at first. */
const holdOf = (get: Getter, paneId: string): HeldNotebook | undefined => {
	const text = get(documentsAtom)[paneId]?.text;
	const held = get(heldAtom)[paneId];
	const notebook = get(notebooksAtom)[paneId];

	if (text === undefined || !notebook || notebook instanceof NotebookError)
		return undefined;

	// the text changed from somewhere else: what came before is not of it
	return held?.text === text
		? held
		: { future: [], notebook, past: [], text };
};

/** Whether there is something to undo, or to do again, in each pane. */
export const notebookStepsAtom = atom((get) => {
	const documents = get(documentsAtom);

	return Object.fromEntries(
		Object.entries(get(heldAtom)).map(([paneId, held]) => {
			const isOf = held?.text === documents[paneId]?.text;

			return [
				paneId,
				{
					canRedo: isOf && Boolean(held?.future.length),
					canUndo: isOf && Boolean(held?.past.length),
				},
			];
		}),
	) as Readonly<
		Partial<Record<string, { canRedo: boolean; canUndo: boolean }>>
	>;
});

/** The notebooks whose cells may run, with what their code said when it was said so. */
export const trustedNotebooksAtom = atomWithStorage<TrustedNotebooks>(
	'vektora.notebook-trust',
	{},
	undefined,
	{ getOnInit: true },
);

/** Lets the cells of a notebook run, as it is now. */
export const trustNotebookAtom = atom(
	null,
	(get, set, path: string, notebook: Notebook) => {
		const mark = codeMark(notebook);

		if (mark && get(trustedNotebooksAtom)[path] !== mark)
			set(trustedNotebooksAtom, {
				...get(trustedNotebooksAtom),
				[path]: mark,
			});
	},
);

/** Keeps the trust of a notebook that gets its first file, or another one. */
export const moveTrustAtom = atom(
	null,
	(get, set, from: string, to: string) => {
		const { [from]: mark, ...others } = get(trustedNotebooksAtom);

		if (mark) set(trustedNotebooksAtom, { ...others, [to]: mark });
	},
);

/** Keeps a notebook and writes it to the text of its pane, which is saved apart. */
const holdAtom = atom(
	null,
	(get, set, paneId: string, next: Omit<HeldNotebook, 'text'>) => {
		const documents = get(documentsAtom);
		const text = writeNotebook(next.notebook);
		const before = get(notebooksAtom)[paneId];
		const path = documents[paneId]?.path;

		// what the person writes here is theirs: it runs if what there was did
		if (
			path &&
			before &&
			!(before instanceof NotebookError) &&
			isNotebookTrusted(get(trustedNotebooksAtom), path, before)
		)
			set(trustNotebookAtom, path, next.notebook);

		set(heldAtom, (all) => ({
			// the panes that are gone leave nothing behind
			...Object.fromEntries(
				Object.entries(all).filter(([id]) => id in documents),
			),
			[paneId]: { ...next, text },
		}));
		set(changeDocumentAtom, { paneId, text });
	},
);

export interface NotebookEdit {
	paneId: string;
	/** What is typed: a change that follows another one of the same is one with it. */
	burst?: string;
	/**
	 * Whether it is not of the person, as what running a cell gives: it is not undone,
	 * and undoing something else keeps it.
	 */
	isGiven?: boolean;
	/** Gives the notebook with the change; the same one when there is none. */
	edit: (notebook: Notebook) => Notebook;
}

/** Changes the notebook of a pane. */
export const editNotebookAtom = atom(
	null,
	(get, set, { paneId, burst, edit, isGiven }: NotebookEdit) => {
		const held = holdOf(get, paneId);

		if (!held || get(documentsAtom)[paneId]?.isTruncated) return;

		const notebook = edit(held.notebook);

		if (notebook === held.notebook) return;

		if (isGiven)
			return set(holdAtom, paneId, {
				...held,
				future: held.future.map(edit),
				notebook,
				past: held.past.map(edit),
			});

		const isSame = burst !== undefined && burst === held.burst;

		set(holdAtom, paneId, {
			burst,
			future: [],
			notebook,
			past: isSame
				? held.past
				: [...held.past, held.notebook].slice(-STEPS),
		});
	},
);

/** Undoes the last change of the notebook of a pane, or does it again. */
export const stepNotebookAtom = atom(
	null,
	(get, set, paneId: string, way: 'redo' | 'undo') => {
		const held = holdOf(get, paneId);

		if (!held) return;

		const [from, to] =
			way === 'undo'
				? [held.past, held.future]
				: [held.future, held.past];
		const notebook = from.at(-1);

		if (!notebook) return;

		const left = from.slice(0, -1);
		const passed = [...to, held.notebook];

		set(holdAtom, paneId, {
			future: way === 'undo' ? passed : left,
			notebook,
			past: way === 'undo' ? left : passed,
		});
	},
);

const currentAtom = atom<Readonly<Partial<Record<string, string>>>>({});

/** The cell that is chosen in each pane, by its key. */
export const currentCellsAtom = atom(
	(get) => get(currentAtom),
	(_get, set, paneId: string, key: string) =>
		set(currentAtom, (all) =>
			all[paneId] === key ? all : { ...all, [paneId]: key },
		),
);
