import { atom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { tidyPath } from '../../files/files.model.ts';

/** The choice that leaves a file with no colours. */
export const PLAIN = 'plain';

/** The most files whose language is kept: the last that were chosen. */
const FILES_MAX = 200;

/** The languages the person chose, over the ones the names of the files tell. */
export interface LanguageChoices {
	/** By extension, in lower case and with no dot. */
	extensions: Readonly<Record<string, string>>;
	/** By the path of the file. */
	files: Readonly<Record<string, string>>;
}

/** What is chosen before anything is. */
export const NO_CHOICES: LanguageChoices = { extensions: {}, files: {} };

/** The languages the person chose, kept for the next run. */
export const languageChoicesAtom = atomWithStorage<LanguageChoices>(
	'vektora.languages',
	NO_CHOICES,
	undefined,
	{ getOnInit: true },
);

/** The key a file is kept by: one spelling of its path. */
const keyOf = (path: string) => tidyPath(path).toLowerCase();

/** A table without one of its rows. */
const without = (table: Readonly<Record<string, string>>, key: string) =>
	Object.fromEntries(Object.entries(table).filter(([name]) => name !== key));

/**
 * What the person chose for a file: for it, or for all that end as it does.
 *
 * @param choices - what is chosen
 * @param path - the path of the file
 * @param extension - its extension
 *
 * @returns the language, or `plain`; nothing when none was chosen
 */
export const chosenFor = (
	{ extensions, files }: LanguageChoices,
	path: string,
	extension: string,
) => {
	const key = keyOf(path);

	if (Object.hasOwn(files, key)) return files[key];

	return Object.hasOwn(extensions, extension)
		? extensions[extension]
		: undefined;
};

/** Chooses the language of one file; with none, it is told by its name again. */
export const chooseLanguageAtom = atom(
	null,
	(get, set, { id, path }: { id?: string; path: string }) => {
		const held = get(languageChoicesAtom);
		const key = keyOf(path);
		const files = Object.entries(without(held.files, key));

		if (id !== undefined) files.push([key, id]);

		set(languageChoicesAtom, {
			...held,
			files: Object.fromEntries(files.slice(-FILES_MAX)),
		});
	},
);

/**
 * Chooses the language of every file that ends the same way; with none, they are told
 * by their extension again. The file it was asked from follows it.
 */
export const chooseForExtensionAtom = atom(
	null,
	(
		get,
		set,
		{
			id,
			extension,
			path,
		}: { id?: string; extension: string; path: string },
	) => {
		const held = get(languageChoicesAtom);
		const extensions = without(held.extensions, extension);

		set(languageChoicesAtom, {
			files: without(held.files, keyOf(path)),
			extensions:
				id === undefined
					? extensions
					: { ...extensions, [extension]: id },
		});
	},
);
