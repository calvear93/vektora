import { type IconName, type IconTileColor } from '#libs/ui-core';
import { type AppTexts } from '../../../i18n/en.ts';
import { type FileHit } from '../../../ipc/ipc.model.ts';
import {
	type FileMark,
	joinPath,
	nameOf,
	parentOf,
} from '../../files/files.model.ts';
import { languageOf, viewOf } from '../../viewers/language.model.ts';
import { type ItemState, type SearchItem } from '../omnisearch.model.ts';

/** What the files are told by. */
export interface FileSources {
	/** What git says of each, by its whole path in lower case. */
	marks: ReadonlyMap<string, FileMark>;
	/** The whole paths of the files that are open, in lower case. */
	open: ReadonlySet<string>;
	/** The folder their paths are from. */
	root: string;
	texts: AppTexts;
}

export interface FileHandlers {
	/** Opens a file; beside the current pane when there is room for it. */
	open: (path: string, line?: number) => void;
	openBeside?: (path: string) => void;
}

interface Look {
	color: IconTileColor;
	icon: IconName;
}

const DATA = new Set(['json', 'xml', 'yaml']);

/**
 * The icon of a file and its colour, by what it holds: code, data, a page to read, a
 * picture.
 *
 * @param path - the file
 *
 * @returns its icon and its colour
 */
export const fileLook = (path: string): Look => {
	const view = viewOf(path);
	const language = languageOf(path);

	if (view === 'image') return { color: 'pink', icon: 'eye' };
	if (view === 'markdown' || view === 'pdf')
		return { color: 'teal', icon: 'document' };
	if (view === 'dbml' || language === 'sql')
		return { color: 'green', icon: 'database' };
	if (view === 'bpmn' || view === 'mermaid')
		return { color: 'purple', icon: 'workflow' };
	if (view === 'http') return { color: 'green', icon: 'send' };
	if (language && DATA.has(language))
		return { color: 'orange', icon: 'settings' };
	if (language) return { color: 'blue', icon: 'code' };

	return { color: 'graphite', icon: 'file' };
};

const MARK_TONES = {
	added: 'success',
	conflict: 'danger',
	deleted: 'danger',
	modified: 'warning',
	untracked: 'success',
} as const satisfies Record<string, ItemState['tone']>;

const isMarked = (
	mark: FileMark | undefined,
): mark is keyof typeof MARK_TONES => mark !== undefined && mark in MARK_TONES;

/** The folder of a path from the root; nothing for a file at the root itself. */
const folderOf = (path: string) =>
	path.includes('/') ? parentOf(path) : undefined;

/**
 * Files, by their paths: where each is, and whether it is open or changed.
 *
 * @param paths - the files, from the root
 * @param sources - what they are told by
 * @param handlers - what opens them
 *
 * @returns the files
 */
export const fileItems = (
	paths: readonly string[],
	{ marks, open, root, texts }: FileSources,
	handlers: FileHandlers,
): SearchItem[] =>
	paths.map((path): SearchItem => {
		const whole = joinPath(root, path);
		const mark = marks.get(whole.toLowerCase());
		const { openBeside } = handlers;

		return {
			...fileLook(path),
			id: `file:${whole}`,
			action: texts.search.actions.open,
			detail: folderOf(path),
			// a part of its path finds it too
			keywords: [path],
			kind: 'file',
			label: nameOf(path),
			scope: 'files',
			// a change is what is worth knowing: that it is open comes after
			state: isMarked(mark)
				? { label: texts.files.marks[mark], tone: MARK_TONES[mark] }
				: open.has(whole.toLowerCase())
					? { label: texts.search.states.open, tone: 'neutral' }
					: undefined,
			run: () => handlers.open(whole),
			...(openBeside && {
				alternative: {
					label: texts.files.openBeside,
					run: () => openBeside(whole),
				},
			}),
		};
	});

/**
 * Lines of files that have the text.
 *
 * @param hits - the lines
 * @param root - the folder their paths are from
 * @param texts - the texts of the app
 * @param handlers - what opens them
 *
 * @returns the lines
 */
export const fileTextItems = (
	hits: readonly FileHit[],
	root: string,
	texts: AppTexts,
	handlers: FileHandlers,
): SearchItem[] =>
	hits.map(({ line, path, text }): SearchItem => ({
		...fileLook(path),
		id: `line:${path}:${line}`,
		action: texts.search.actions.open,
		detail: `${path}:${line}`,
		kind: 'file-text',
		label: text,
		scope: 'text',
		run: () => handlers.open(joinPath(root, path), line),
	}));
