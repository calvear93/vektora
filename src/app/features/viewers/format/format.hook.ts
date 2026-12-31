import { toast } from '#libs/ui-core';
import { atom, useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { activePaneAtom } from '../../workspace/workspace.store.ts';
import { changeDocumentAtom, documentsAtom } from '../documents.store.ts';
import { viewOf } from '../language.model.ts';
import {
	cellLanguage,
	cellPath,
	NotebookError,
	partMagic,
	setSource,
	sourceOf,
} from '../notebook/notebook.model.ts';
import {
	currentCellsAtom,
	editNotebookAtom,
	notebooksAtom,
} from '../notebook/notebook.store.ts';
import { FormatError } from './format.error.ts';
import { canFormat, type Formatted, formatText } from './format.model.ts';

/** A text that can be formatted: the one of a document, or of a cell of a notebook. */
interface FormatTarget {
	paneId: string;
	/** The path its language is known by. */
	path: string;
	text: string;
	/** The cell it is of, in a notebook. */
	cell?: string;
	/** The line of the cell that is not of its language: it stays as it is. */
	magic?: string;
}

/** What there is to format in the current pane; nothing when there is nothing. */
const formatTargetAtom = atom((get): FormatTarget | null => {
	const paneId = get(activePaneAtom)?.id ?? '';
	const held = get(documentsAtom)[paneId];

	// what is not all of the file, or is not written as the app writes, is only read
	if (held?.status !== 'ready' || held.isTruncated || held.encoding)
		return null;

	const { path, text } = held;

	if (viewOf(path) !== 'notebook' || held.mode === 'source')
		return canFormat(path) ? { paneId, path, text } : null;

	const notebook = get(notebooksAtom)[paneId];
	const key = get(currentCellsAtom)[paneId];

	if (!notebook || notebook instanceof NotebookError) return null;

	const cell = notebook.cells.find((other) => other.key === key);

	if (!cell) return null;

	const name = cellPath(path, cell.key, cellLanguage(notebook, cell));

	const { code, magic } = partMagic(sourceOf(cell));

	return canFormat(name)
		? { cell: cell.key, magic, paneId, path: name, text: code }
		: null;
});

/** The pane whose document, or whose cell, can be formatted. */
export const formattablePaneAtom = atom(
	(get) => get(formatTargetAtom)?.paneId ?? null,
);

/** What is being formatted, until it ends: one document is formatted at a time. */
const formattingAtom = atom<{ ended: Promise<unknown> } | null>(null);

/**
 * Waits for what is being formatted, if anything is: to format and to save, one right
 * after the other, saves what was formatted.
 */
export const settleFormatAtom = atom(null, async (get) => {
	await get(formattingAtom)?.ended;
});

type Outcome =
	| { error: unknown; kind: 'failed' }
	| { kind: 'done' | 'same'; skipped?: string }
	| { kind: 'ignored' };

/** Formats the current document. What comes out is a change that is not saved. */
export const formatDocumentAtom = atom(
	null,
	async (get, set): Promise<Outcome> => {
		const target = get(formatTargetAtom);

		if (!target || get(formattingAtom)) return { kind: 'ignored' };

		const { paneId, cell } = target;
		let end: () => void = () => undefined;
		const ended = new Promise<void>((resolve) => {
			end = resolve;
		});

		set(formattingAtom, { ended });

		try {
			const { skipped, text }: Formatted = await formatText(
				target.path,
				target.text,
				{
					read: async (path) => (await ipc().files.read(path)).text,
					list: async (folder) =>
						(await ipc().files.list(folder)).map(
							({ name }) => name,
						),
				},
			);
			const now = get(formatTargetAtom);

			// it changed meanwhile: what came out is of a text that is not there any more
			if (now?.path !== target.path || now.text !== target.text)
				return { kind: 'ignored' };

			// a file ends its last line; a cell does not
			const made = cell ? text.replace(/\n$/u, '') : text;

			if (made === target.text) return { kind: 'same', skipped };

			if (cell)
				set(editNotebookAtom, {
					paneId,
					edit: (notebook) =>
						setSource(
							notebook,
							cell,
							`${target.magic ?? ''}${made}`,
						),
				});
			else
				set(changeDocumentAtom, {
					paneId,
					isEditing: true,
					// seen only as a page, the change would not show, nor could it be
					// undone: its text comes beside it
					...(get(documentsAtom)[paneId]?.mode === 'preview'
						? { mode: 'split' as const }
						: {}),
					text: made,
				});

			return { kind: 'done', skipped };
		} catch (error) {
			return { error, kind: 'failed' };
		} finally {
			set(formattingAtom, null);
			end();
		}
	},
);

/**
 * Formats the current document, and says how it went.
 *
 * @returns what formats it; nothing when the current pane has nothing to format
 */
export const useFormatDocument = () => {
	const texts = useAppTexts().viewers;
	const canFormatNow = useAtomValue(formattablePaneAtom) !== null;
	const format = useSetAtom(formatDocumentAtom);

	if (!canFormatNow) return undefined;

	return async () => {
		const outcome = await format();

		if (outcome.kind === 'ignored') return;

		if (outcome.kind === 'failed') {
			const { error } = outcome;

			toast(
				error instanceof FormatError
					? texts.formatInvalid(
							error.line,
							error.fault
								? texts.formatFaults[error.fault]
								: error.message,
						)
					: error instanceof Error
						? error.message
						: String(error),
				{ tone: 'danger' },
			);

			return;
		}

		if (outcome.skipped)
			toast(texts.formatSkipped(outcome.skipped), { tone: 'warning' });
		else if (outcome.kind === 'same')
			toast(texts.formatSame, { tone: 'info' });
	};
};
