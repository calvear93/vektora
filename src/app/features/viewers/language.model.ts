import { type LanguageSupport } from '@codemirror/language';
import { getDefaultStore } from 'jotai';
import {
	chosenFor,
	type LanguageChoices,
	languageChoicesAtom,
	PLAIN,
} from './languages/language-choice.ts';
import { byFile, byName, LANGUAGES } from './languages/languages.table.ts';

/** How a file is shown: as text with its grammar, as a page, or as a picture. */
export type FileView =
	| 'bpmn'
	| 'code'
	| 'csv'
	| 'dbml'
	| 'html'
	| 'http'
	| 'image'
	| 'markdown'
	| 'mermaid'
	| 'notebook'
	| 'pdf';

/** The views that draw something out of a text: it is shown as its source, as what it makes, or both. */
export const hasPage = (
	view: FileView,
): view is
	| 'bpmn'
	| 'csv'
	| 'dbml'
	| 'html'
	| 'http'
	| 'markdown'
	| 'mermaid'
	| 'notebook' =>
	view === 'markdown' ||
	view === 'mermaid' ||
	view === 'csv' ||
	view === 'dbml' ||
	view === 'bpmn' ||
	view === 'html' ||
	view === 'http' ||
	view === 'notebook';

/** The grammar of a file, by the id of its language. */
export type LanguageId = string;

const MARKDOWN = new Set(['markdown', 'md', 'mdx']);

const IMAGES = new Set([
	'bmp',
	'gif',
	'ico',
	'jpeg',
	'jpg',
	'png',
	'svg',
	'webp',
]);

/**
 * The extension of a file, in lower case and without its dot.
 *
 * @param path - the path or the name of the file
 *
 * @returns its extension; empty when it has none
 */
export const extensionOf = (path: string) => {
	const name = path.split(/[/\\]/u).at(-1) ?? '';
	const dot = name.lastIndexOf('.');

	// a name that starts with its only dot (.gitignore) has no extension
	return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
};

/**
 * How a file is shown.
 *
 * @param path - the path of the file
 *
 * @returns the view that suits it
 */
export const viewOf = (path: string): FileView => {
	const extension = extensionOf(path);

	if (MARKDOWN.has(extension)) return 'markdown';
	if (extension === 'mermaid' || extension === 'mmd') return 'mermaid';
	if (extension === 'dbml' || extension === 'vdbml') return 'dbml';
	if (extension === 'bpmn' || extension === 'bpmn2') return 'bpmn';
	if (extension === 'csv' || extension === 'tsv') return 'csv';
	if (extension === 'html' || extension === 'htm') return 'html';
	if (extension === 'ipynb') return 'notebook';
	if (extension === 'pdf') return 'pdf';
	if (extension === 'http' || extension === 'rest') return 'http';

	return IMAGES.has(extension) ? 'image' : 'code';
};

/**
 * The grammar the name of a file tells, whatever the person chose.
 *
 * @param path - the path of the file
 *
 * @returns its grammar; nothing when it is not a known one
 */
export const languageByName = (path: string): LanguageId | undefined =>
	byFile((path.split(/[/\\]/u).at(-1) ?? '').toLowerCase(), extensionOf(path))
		?.id;

/**
 * The grammar of a file: the one the person chose for it, or the one its name tells.
 *
 * @param path - the path of the file
 * @param choices - what the person chose
 *
 * @returns its grammar; nothing when the file is shown as plain text
 */
export const languageOf = (
	path: string,
	choices: LanguageChoices = getDefaultStore().get(languageChoicesAtom),
): LanguageId | undefined => {
	const chosen = chosenFor(choices, path, extensionOf(path));

	if (chosen === PLAIN) return undefined;

	return chosen !== undefined && LANGUAGES.some(({ id }) => id === chosen)
		? chosen
		: languageByName(path);
};

/**
 * The grammar a block of code names, as Markdown writes it after its fence: an
 * extension (`ts`) or the name of the language (`typescript`).
 *
 * @param name - what follows the fence
 *
 * @returns its grammar; nothing when it is not a known one
 */
export const languageOfName = (name: string): LanguageId | undefined =>
	byName(name)?.id;

/**
 * Brings a grammar, the first time a file needs it.
 *
 * @param id - the grammar
 *
 * @returns what colours it
 */
export const loadLanguage = (id: LanguageId): Promise<LanguageSupport> =>
	LANGUAGES.find((other) => other.id === id)?.load() ??
	Promise.reject(new Error(`${id} is not a known language`));

/**
 * The name of the language of a file.
 *
 * @param path - the path of the file
 * @param choices - what the person chose
 *
 * @returns its name; nothing for a file with no grammar
 */
export const languageName = (path: string, choices?: LanguageChoices) => {
	const id = languageOf(path, choices);

	return LANGUAGES.find((language) => language.id === id)?.name;
};
