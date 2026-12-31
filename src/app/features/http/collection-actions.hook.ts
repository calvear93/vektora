import { toast, useDialogs } from '#libs/ui-core';
import { useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { appErrorOf } from '../../ipc/app-error.ts';
import { errorWords } from '../../ipc/error-words.ts';
import { ipc } from '../../ipc/ipc.ts';
import {
	isFileName,
	joinPath,
	nameOf,
	parentOf,
} from '../files/files.model.ts';
import { renameDocumentsAtom } from '../workspace/workspace.store.ts';
import { loadHttpFilesAtom } from './http-files.store.ts';

/** How many names a copy tries before it gives up: `x (copy)`, `x (copy 2)`… */
const COPY_TRIES = 20;

/**
 * The name of a copy of a file or a folder: the mark goes before the extension.
 *
 * @param name - the name that is copied
 * @param copyOf - how a copy is named, in the language of the app
 * @param turn - which try this is, from 1
 *
 * @returns the name
 */
export const copyName = (
	name: string,
	copyOf: (name: string) => string,
	turn: number,
) => {
	const dot = name.lastIndexOf('.');
	const [stem, extension] =
		dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
	const marked = copyOf(stem);
	const numbered = turn > 1 ? marked.replace(/\)$/, ` ${turn})`) : marked;

	return `${numbered}${extension}`;
};

/**
 * What is done to a collection (a file of requests) or to a folder of them: it is given
 * another name, copied beside itself, or sent to the recycle bin. The list is read again
 * after each, and what is open of it follows its new name.
 *
 * @returns the actions
 */
export const useCollectionActions = () => {
	const app = useAppTexts();
	const texts = app.files;
	const dialogs = useDialogs();
	const reload = useSetAtom(loadHttpFilesAtom);
	const renameDocuments = useSetAtom(renameDocumentsAtom);

	const attempt = async (run: () => Promise<void>) => {
		try {
			await run();
		} catch (error) {
			toast(errorWords(error), { tone: 'danger' });
		}

		await reload();
	};

	const rename = async (path: string) => {
		const before = nameOf(path);
		const dot = before.lastIndexOf('.');
		const extension = dot > 0 ? before.slice(dot) : '';
		const given = await dialogs.prompt({
			confirmLabel: texts.rename,
			defaultValue: before,
			label: texts.name,
			required: true,
			title: texts.renameOf(before),
			validate: (name) => (isFileName(name) ? undefined : texts.badName),
		});

		if (!given) return;

		// a file of requests stays one: its extension is put back when it is left out
		const name =
			extension && !given.trim().includes('.')
				? `${given.trim()}${extension}`
				: given.trim();

		if (name === before) return;

		const to = joinPath(parentOf(path), name);

		await attempt(async () => {
			await ipc().files.rename(path, to);
			renameDocuments({ from: path, to });
		});
	};

	const duplicate = (path: string) =>
		attempt(async () => {
			for (let turn = 1; turn <= COPY_TRIES; turn++) {
				const to = joinPath(
					parentOf(path),
					copyName(nameOf(path), app.http.list.copyOf, turn),
				);

				try {
					await ipc().files.put(path, to, {
						moves: false,
						replaces: false,
					});

					return;
				} catch (error) {
					// that name is taken: the next one is tried
					if (
						appErrorOf(error).code !== 'files.exists' ||
						turn === COPY_TRIES
					)
						throw error;
				}
			}
		});

	const trash = async (path: string) => {
		const isSure = await dialogs.confirm({
			confirmLabel: texts.delete,
			message: texts.deleteHint,
			icon: 'trash',
			title: texts.deleteOf(nameOf(path)),
			tone: 'danger',
		});

		if (isSure) await attempt(() => ipc().files.trash(path));
	};

	return { duplicate, rename, trash };
};
