import { errorWords } from '../../ipc/error-words.ts';
import { toast, useDialogs } from '#libs/ui-core';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ipc } from '../../ipc/ipc.ts';
import {
	isWholePath,
	joinPath,
	nativePath,
	tidyPath,
} from '../files/files.model.ts';

/** A text to be a file of its own. */
export interface TextToSave {
	/** The name it is suggested. */
	name: string;
	text: string;
	title: string;
	/** The folder it is suggested; without it only the name is. */
	folder?: string;
}

/**
 * Asks where a text goes and writes it there. A file that is there already is left
 * alone: another name is asked for.
 *
 * @returns what saves a text; gives whether it was saved
 */
export const useSaveText = () => {
	const texts = useAppTexts();
	const dialogs = useDialogs();

	return async ({ folder, name, text, title }: TextToSave) => {
		const where = await dialogs.prompt({
			confirmLabel: texts.api.save,
			defaultValue: folder ? nativePath(joinPath(folder, name)) : name,
			hint: texts.viewers.saveAsHint,
			label: texts.viewers.saveAsLabel,
			required: true,
			title,
			validate: (typed) =>
				isWholePath(typed) ? undefined : texts.viewers.saveAsWhole,
		});

		if (!where) return false;

		const to = tidyPath(where.trim());

		try {
			await ipc().files.create(to, false);
			await ipc().files.write(to, text);
			toast(texts.api.savedAt(nativePath(to)), { tone: 'success' });

			return true;
		} catch (error) {
			toast(errorWords(error), {
				tone: 'danger',
			});

			return false;
		}
	};
};
