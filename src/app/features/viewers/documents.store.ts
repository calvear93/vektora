import { errorWords } from '../../ipc/error-words.ts';
import { toast } from '#libs/ui-core';
import { atom, type Getter } from 'jotai';
import { appErrorOf } from '../../ipc/app-error.ts';
import { ipc } from '../../ipc/ipc.ts';
import { nameOf, parentOf } from '../files/files.model.ts';
import { isDraft } from '../workspace/tabs.model.ts';
import { newApiDraftAtom } from '../api/client/api.store.ts';
import {
	openDraftAtom,
	updatePaneAtom,
	workspaceAtom,
} from '../workspace/workspace.store.ts';
import { configAtom } from '../../store/config.store.ts';
import { cursorLineOf } from './code/cursor-line.ts';
import { viewOf } from './language.model.ts';
import { tidied } from './tidy.model.ts';

/** How a Markdown file is shown: its text, the page it makes, or both. */
export type MarkdownMode = 'preview' | 'source' | 'split';

/** A file as a document pane holds it. */
export interface DocumentState {
	/** Whether the person asked to change it. */
	isEditing: boolean;
	/** How it is shown, for Markdown. */
	mode: MarkdownMode;
	path: string;
	/** The text as it is in the file. */
	saved: string;
	status: 'binary' | 'error' | 'image' | 'loading' | 'ready';
	/** The text as the person has it. */
	text: string;
	error?: string;
	/** The picture, as a URL that holds it. */
	image?: string;
	/** Whether what is held of a long file is its end. */
	/** How the file was written when it is not UTF-8: it is only read then. */
	encoding?: string;
	isFromEnd?: boolean;
	/** Whether the file is longer than what was read of it: it is not changed then. */
	isTruncated?: boolean;
	/** What tells the version of the file that was read: given back when it is saved. */
	stamp?: string;
}

/**
 * The panes whose file changed on disk since it was read, and were asked to save: the
 * person says which of the two stays.
 */
export const saveConflictsAtom = atom<string[]>([]);

/** What each document pane holds, by the pane. It outlives a change of tab. */
export const documentsAtom = atom<Record<string, DocumentState>>({});

const reason = errorWords;

/**
 * Reads the file of a document pane. What the person changed and did not save is
 * kept: the file is not read over it.
 */
export const loadDocumentAtom = atom(
	null,
	async (get, set, { paneId, path }: { paneId: string; path: string }) => {
		const open = new Set(
			get(workspaceAtom).tabs.flatMap(({ panes }) =>
				panes.map(({ id }) => id),
			),
		);
		const put = (state: DocumentState) =>
			set(documentsAtom, (documents) => ({
				// the panes that are gone leave nothing behind
				...Object.fromEntries(
					Object.entries(documents).filter(([id]) => open.has(id)),
				),
				[paneId]: state,
			}));
		const held = get(documentsAtom)[paneId];
		const isSame = held?.path === path;

		// a draft is in no file: what it holds is all there is of it
		if (isDraft(path)) {
			if (!isSame)
				put({
					isEditing: true,
					mode: 'split',
					path,
					saved: '',
					status: 'ready',
					text: '',
				});

			return;
		}

		// renamed with changes not saved: the text stays, under its new path. A notebook
		// is changed without being edited as a text, and keeps its cells too
		if (held && !isSame && held.text !== held.saved)
			return put({ ...held, path });
		if (isSame && held.text !== held.saved) return;

		const base: DocumentState = {
			isEditing: isSame && held.isEditing,
			mode: isSame ? held.mode : 'preview',
			path,
			saved: '',
			status: 'loading',
			text: '',
		};

		if (!isSame) put(base);

		/** Whether the pane went to another file while this one was read. */
		const isGone = () => {
			const now = get(documentsAtom)[paneId];

			return now !== undefined && now.path !== path;
		};

		try {
			// asked before it is read again: what did not change on the disk is not
			// brought once more, which for a picture or a PDF is all of it
			const stamp =
				isSame && (held.status === 'ready' || held.status === 'image')
					? await ipc()
							.files.stamp(path)
							.catch(() => '')
					: '';

			if (stamp !== '' && stamp === held?.stamp) return;

			if (viewOf(path) === 'image' || viewOf(path) === 'pdf') {
				const [image, read] = await Promise.all([
					ipc().files.readImage(path),
					ipc()
						.files.stamp(path)
						.catch(() => ''),
				]);

				// a large one takes a while: the pane may show another file by now
				if (isGone()) return;

				return put({ ...base, image, stamp: read, status: 'image' });
			}

			const file = await ipc().files.read(path);
			const now = get(documentsAtom)[paneId];

			// the person started typing, or went to another file, meanwhile
			if (now && (now.path !== path || now.text !== now.saved)) return;
			if (
				now?.status === 'ready' &&
				now.saved === file.text &&
				!file.binary
			)
				return;

			put({
				...base,
				isEditing: base.isEditing && !file.truncated && !file.encoding,
				encoding: file.encoding,
				isFromEnd: file.fromEnd,
				isTruncated: file.truncated,
				saved: file.text,
				stamp: file.stamp,
				status: file.binary ? 'binary' : 'ready',
				text: file.text,
			});
		} catch (error) {
			if (!isGone())
				put({ ...base, error: reason(error), status: 'error' });
		}
	},
);

/** Changes what a document pane holds: its text, how it is shown, whether it is edited. */
export const changeDocumentAtom = atom(
	null,
	(
		get,
		set,
		{
			paneId,
			...change
		}: Partial<Pick<DocumentState, 'isEditing' | 'mode' | 'text'>> & {
			paneId: string;
		},
	) => {
		const held = get(documentsAtom)[paneId];

		if (!held) return;

		const next = { ...held, ...change };
		const pane = get(workspaceAtom)
			.tabs.flatMap(({ panes }) => panes)
			.find(({ id }) => id === paneId);
		const isDirty = next.text !== next.saved;

		set(documentsAtom, { ...get(documentsAtom), [paneId]: next });

		// a file that is being changed is not a look any more: its tab stays
		if (
			pane?.document &&
			(Boolean(pane.isDirty) !== isDirty ||
				(isDirty && pane.document.isPreview))
		)
			set(updatePaneAtom, {
				paneId,
				change: {
					isDirty,
					document: {
						...pane.document,
						isPreview: pane.document.isPreview && !isDirty,
					},
				},
			});
	},
);

/** The panes whose file is being written right now. */
const saving = new Set<string>();

/** The text of a document as the settings of the editors want it in its file. */
const tidy = (get: Getter, { path, text }: DocumentState, place = path) => {
	const editor = get(configAtom)?.editor;

	return editor
		? tidied(text, editor, { line: cursorLineOf(path), path: place })
		: text;
};

/**
 * Writes what the person has to the file of a document pane. A file that an agent, or
 * another program, changed since it was read is not written over: the person is asked
 * (`saveConflictsAtom`), and `isForced` is their yes.
 */
export const saveDocumentAtom = atom(
	null,
	async (get, set, paneId: string, isForced = false) => {
		const held = get(documentsAtom)[paneId];

		if (held?.status !== 'ready' || held.isTruncated || held.encoding)
			return;
		// a draft has no file to be written to: it is saved as one first
		if (held.text === held.saved || isDraft(held.path)) return;

		// one at a time: a second one, asked while the first is on its way, would find
		// the file changed by the first and take it for someone else's
		if (saving.has(paneId)) return;

		const text = tidy(get, held);
		let stamp: string;

		// in the editor too, where it is one more change that can be undone
		if (text !== held.text)
			set(documentsAtom, {
				...get(documentsAtom),
				[paneId]: { ...held, text },
			});
		saving.add(paneId);

		try {
			stamp = await ipc().files.write(
				held.path,
				text,
				isForced ? undefined : held.stamp,
			);
		} catch (error) {
			saving.delete(paneId);

			if (appErrorOf(error).code === 'files.changed_outside')
				set(saveConflictsAtom, [
					...get(saveConflictsAtom).filter((id) => id !== paneId),
					paneId,
				]);
			else toast(reason(error), { tone: 'danger' });

			return;
		}

		saving.delete(paneId);

		const now = get(documentsAtom)[paneId];

		if (!now) return;

		set(documentsAtom, {
			...get(documentsAtom),
			[paneId]: { ...now, saved: text, stamp },
		});
		// what was typed while it was being written is still to save
		set(changeDocumentAtom, { paneId });
	},
);

/** Throws away what the person has of a document pane, and reads its file again. */
export const reloadDocumentAtom = atom(
	null,
	async (get, set, paneId: string) => {
		const held = get(documentsAtom)[paneId];

		if (!held) return;

		set(documentsAtom, {
			...get(documentsAtom),
			[paneId]: { ...held, text: held.saved },
		});
		set(changeDocumentAtom, { paneId });
		await set(loadDocumentAtom, { paneId, path: held.path });
	},
);

/**
 * Opens a draft with a text to start from: something to write and try before it is
 * a file. It is typed in at once, beside what it makes.
 */
export const newDraftAtom = atom(
	null,
	(
		get,
		set,
		{
			extension,
			isRead = false,
			name,
			text,
		}: {
			extension: string;
			name: string;
			text: string;
			/** Shown as what it makes, and not beside its text. */
			isRead?: boolean;
		},
	) => {
		if (extension === 'http')
			return void set(newApiDraftAtom, { name, text });

		const paneId = set(openDraftAtom, { extension, name });
		const pane = get(workspaceAtom)
			.tabs.flatMap(({ panes }) => panes)
			.find(({ id }) => id === paneId);

		if (!pane?.document) return;

		set(documentsAtom, {
			...get(documentsAtom),
			[paneId]: {
				isEditing: true,
				path: pane.document.path,
				// closing it untouched throws nothing away
				saved: text,
				status: 'ready',
				text,
				// a notebook is written in its own form; the rest, beside what it makes
				mode:
					isRead || viewOf(pane.document.path) === 'notebook'
						? 'preview'
						: 'split',
			},
		});
	},
);

/**
 * Writes a draft to a file of its own, and makes its pane a document of that file.
 * A file that is already there is left alone: the person picks another name.
 */
export const saveDraftAtom = atom(
	null,
	async (get, set, { paneId, path }: { paneId: string; path: string }) => {
		const held = get(documentsAtom)[paneId];

		if (held?.status !== 'ready' || !isDraft(held.path)) return;

		const text = tidy(get, held, path);
		let stamp: string;

		if (text !== held.text)
			set(documentsAtom, {
				...get(documentsAtom),
				[paneId]: { ...held, text },
			});

		try {
			await ipc().files.create(path, false);
			stamp = await ipc().files.write(path, text);
		} catch (error) {
			toast(reason(error), { tone: 'danger' });

			return;
		}

		const now = get(documentsAtom)[paneId];

		if (!now) return;

		set(documentsAtom, {
			...get(documentsAtom),
			[paneId]: { ...now, path, saved: text, stamp },
		});
		set(updatePaneAtom, {
			paneId,
			change: {
				cwd: parentOf(path),
				document: { isPreview: false, path },
				// what was typed while it was being written is still to save
				isDirty: now.text !== text,
				title: nameOf(path),
			},
		});
	},
);
