import { atom } from 'jotai';
import { type Draft } from '../../drafts/drafts.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { newDraftAtom } from '../../viewers/documents.store.ts';
import {
	defaultShellAtom,
	openDocumentAtom,
	openTerminalAtom,
	shellsAtom,
	workspaceAtom,
} from '../../workspace/workspace.store.ts';
import { typeOnceOpen } from '../type-once-open.ts';
import { type PathLink } from './path-links.ts';
import { shellFor, typedToRun } from './run-code.model.ts';
import { type Readable, readableOf } from './tables.model.ts';

/** Opens a file a terminal names at its line; a folder, where the system shows it. */
export const openPathAtom = atom(
	null,
	(_get, set, { isBeside, link }: { isBeside: boolean; link: PathLink }) => {
		if (link.isDir)
			return void ipc()
				.files.reveal(link.path)
				.catch(() => undefined);

		set(openDocumentAtom, {
			isBeside,
			path: link.path,
			...(link.line && { line: link.line }),
		});
	},
);

/** What names a document made of what a command wrote. */
const nameOf = (command: string) =>
	command
		.trim()
		.split(/\s+/u)
		.slice(0, 2)
		.join('-')
		.replaceAll(/[^\p{L}\p{N}\-._]+/gu, '')
		.replace(/^[-.]+/u, '')
		.slice(0, 40);

/** Opens what was written in a terminal as a document of its own, not saved. */
export const openOutputAtom = atom(
	null,
	(
		_get,
		set,
		{
			command = '',
			name,
			readable,
			text,
		}: {
			name: string;
			text: string;
			command?: string;
			readable?: Readable;
		},
	) =>
		set(newDraftAtom, {
			extension: readable?.extension ?? 'txt',
			isRead: readable?.extension === 'csv',
			name: nameOf(command) || name,
			text: readable?.text ?? text,
		}),
);

/** Runs a code Claude wrote in a terminal of its own, in the folder of the one it is in. */
export const runCodeAtom = atom(
	null,
	async (get, set, { draft, paneId }: { draft: Draft; paneId: string }) => {
		const typed = typedToRun(draft.markdown, draft.title);
		const shell = shellFor(
			draft.title,
			get(shellsAtom),
			get(defaultShellAtom),
		);

		if (!typed || !shell) return;

		const from = get(workspaceAtom)
			.tabs.flatMap(({ panes }) => panes)
			.find(({ id }) => id === paneId);
		const opened = set(
			openTerminalAtom,
			shell,
			from?.cwd ?? from?.launch.cwd,
		);

		if (opened) await typeOnceOpen(opened, typed);
	},
);

/**
 * What a draft is besides its text: a table, or a JSON.
 *
 * @param draft - the draft
 *
 * @returns the document; nothing for any other
 */
export const readableDraft = (draft: Draft) => {
	if (draft.kind === 'table')
		return readableOf(draft.markdown.replaceAll(/\*\*|`/gu, ''));

	return draft.kind === 'code' && /^json[5cl]?$/iu.test(draft.title)
		? readableOf(draft.markdown)
		: undefined;
};
