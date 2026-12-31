import { toast } from '#libs/ui-core';
import { useEffect } from 'react';
import { errorWords } from '../../ipc/error-words.ts';
import { ipc } from '../../ipc/ipc.ts';
import { DROP_MAX, FILE_FIELD, isPlainPath } from './drop.model.ts';

export type FileField = HTMLInputElement | HTMLTextAreaElement;

/**
 * The files the clipboard holds. Text wins: a cell of a sheet comes with its picture
 * too, and is pasted as text.
 *
 * @param data - what is pasted
 *
 * @returns the files; none when there is a text to paste
 */
export const filesIn = (data: DataTransfer | null): File[] =>
	data && !data.types.includes('text/plain') ? [...data.files] : [];

/**
 * Where the files that are pasted are. The ones copied in the file manager are told by
 * the system, which the page is not; a picture that is in no file is kept as one.
 *
 * @param files - what the clipboard gives the page
 *
 * @returns their paths
 */
export const pastedPaths = async (files: readonly File[]) => {
	const copied = await ipc()
		.clipboardFiles()
		.catch(() => []);

	if (copied.length > 0) return copied.filter(isPlainPath).slice(0, DROP_MAX);

	return Promise.all(
		files
			.filter(({ type }) => type.startsWith('image/'))
			.map(async (file) =>
				ipc().pasteImage(new Uint8Array(await file.arrayBuffer())),
			),
	);
};

/**
 * Some paths as they go in a sentence, each in quotes when it has spaces.
 *
 * @param paths - the paths
 * @param before - what is written before them
 *
 * @returns what to write, apart from what is around it
 */
export const pathsAsText = (paths: readonly string[], before: string) =>
	`${/(?:^|\s)$/u.test(before) ? '' : ' '}${paths
		.map((path) => {
			const native = /^(?:[a-z]:|\\\\)/iu.test(path)
				? path.replaceAll('/', '\\')
				: path;

			return /\s/u.test(native) ? `"${native}"` : native;
		})
		.join(' ')} `;

/**
 * Writes the paths of some files in a field, where the person was writing; at its end,
 * when they were not in it. It is written as they would: it can be undone.
 *
 * @param field - the field
 * @param paths - the paths
 */
export const writePaths = (field: FileField, paths: readonly string[]) => {
	if (paths.length === 0) return;
	if (document.activeElement !== field) {
		field.focus();
		field.setSelectionRange(field.value.length, field.value.length);
	}

	const { selectionEnd, selectionStart } = field;

	// the caret leaves and comes back: what was typed before is not undone with this
	field.setSelectionRange(0, 0);
	field.setSelectionRange(selectionStart, selectionEnd);
	document.execCommand(
		'insertText',
		false,
		pathsAsText(paths, field.value.slice(0, field.selectionStart ?? 0)),
	);
};

/** Has files and pictures pasted in the fields that take them go in as their paths. */
export const useFieldPaste = () => {
	useEffect(() => {
		const onPaste = (event: ClipboardEvent) => {
			const field =
				event.target instanceof Element &&
				event.target.closest<FileField>(FILE_FIELD);
			const files = filesIn(event.clipboardData);

			if (!field || files.length === 0) return;

			event.preventDefault();
			void pastedPaths(files)
				.then((paths) => writePaths(field, paths))
				.catch((error: unknown) =>
					toast(errorWords(error), { tone: 'danger' }),
				);
		};

		document.addEventListener('paste', onPaste);

		return () => document.removeEventListener('paste', onPaste);
	}, []);
};
