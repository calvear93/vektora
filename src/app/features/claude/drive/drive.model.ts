import { type ToDo } from '../../../ipc/ipc.model.ts';
import { type Tab, tabTitle } from '../../workspace/tabs.model.ts';

/** How much of an id names a pane or a tab: enough not to be taken for another one. */
const ID_SHOWN = 8;

/** The fewest letters of an id that are looked for. */
const ID_MIN = 4;

/** How many actions are remembered for each terminal. */
const KEPT = 100;

/** How long a name Claude gives to a tab may be. */
export const NAME_MAX = 60;

/** How many lines of a terminal are read when it is not said. */
export const LINES = 100;

/** How long after the last key the person is still writing, in milliseconds. */
export const WRITING = 4000;

/** Something Claude did in the app, or wanted to. */
export interface Driven {
	id: string;
	/** When, in milliseconds. */
	at: number;
	/** The tool of the app it used. */
	name: string;
	state: 'done' | 'failed' | 'refused';
	/** What it was about, in one line. */
	what: string;
}

/** A field of what a tool was given, as text. */
export const textOf = ({ input }: Pick<ToDo, 'input'>, name: string) => {
	const value = input[name];

	return typeof value === 'string' ? value : '';
};

/** A field of what a tool was given, as a number. */
export const numberOf = ({ input }: Pick<ToDo, 'input'>, name: string) => {
	const value = input[name];

	return typeof value === 'number' ? value : undefined;
};

/**
 * What an action is about, in one line.
 *
 * @param todo - the action
 *
 * @returns the line; empty for one that needs none
 */
export const whatOf = (todo: Pick<ToDo, 'input' | 'name'>) => {
	const line = [
		textOf(todo, 'method'),
		textOf(todo, 'path') ||
			textOf(todo, 'command') ||
			textOf(todo, 'text') ||
			textOf(todo, 'url') ||
			textOf(todo, 'panel') ||
			textOf(todo, 'name') ||
			textOf(todo, 'title') ||
			textOf(todo, 'color'),
		numberOf(todo, 'line'),
	]
		.filter(Boolean)
		.join(' ');

	return line.length > 200 ? `${line.slice(0, 199)}…` : line;
};

/** An id as Claude is told it. */
export const shortId = (id: string) => id.slice(0, ID_SHOWN);

/**
 * What an id Claude gives names.
 *
 * @param all - what there is
 * @param id - the start of an id
 *
 * @returns the one it names; nothing when there is none, or several
 */
export const named = <Item extends { id: string }>(
	all: readonly Item[],
	id: string,
) => {
	if (id.length < ID_MIN && !all.some((one) => one.id === id))
		return undefined;

	const found = all.filter((one) => one.id.startsWith(id));

	return found.length === 1 ? found[0] : undefined;
};

/**
 * What is open, as Claude is told it: names and folders, not what they hold.
 *
 * @param tabs - the tabs
 * @param options - what else is known
 * @param options.ownId - the pane Claude is in
 * @param options.shown - the tabs on show
 * @param options.told - the panes with an agent
 *
 * @returns the list, as JSON
 */
export const listOpen = (
	tabs: readonly Tab[],
	{
		ownId,
		shown,
		told,
	}: { ownId: string; shown: readonly string[]; told: ReadonlySet<string> },
) =>
	JSON.stringify(
		tabs.map((tab) => ({
			isShown: shown.includes(tab.id),
			name: tabTitle(tab),
			tab: shortId(tab.id),
			panes: tab.panes.map((pane) => ({
				id: shortId(pane.id),
				file: pane.document?.path,
				folder: pane.cwd ?? pane.launch.cwd,
				isYou: pane.id === ownId || undefined,
				kind: told.has(pane.id) ? 'agent' : pane.kind,
				name: pane.title,
			})),
		})),
		undefined,
		1,
	);

/**
 * The last lines of a text.
 *
 * @param text - the text
 * @param count - how many
 *
 * @returns the lines
 */
export const lastLines = (text: string, count: number) =>
	text.trimEnd().split('\n').slice(-count).join('\n');

/** A path as it is compared: with one kind of slash, and in lower case. */
const comparable = (path: string) =>
	path.replaceAll('\\', '/').replace(/\/$/u, '').toLowerCase();

/**
 * Finds among the changed files the one Claude names, from the folder it works in or
 * whole. Only what git lists is found: nothing is looked for on the disk.
 *
 * @param files - the files git says changed, from the root of the repository
 * @param options - where they are
 * @param options.folder - the folder Claude works in
 * @param options.path - the path it gave
 * @param options.root - the root of the repository
 *
 * @returns the file; nothing when it did not change
 */
export const changedFile = <File extends { path: string }>(
	files: readonly File[],
	{ folder, path, root }: { folder: string; path: string; root: string },
) => {
	const asked = comparable(path).replace(/^\.\//u, '');
	const places = new Set([`${comparable(folder)}/${asked}`, asked]);

	return files.find((file) =>
		places.has(`${comparable(root)}/${comparable(file.path)}`),
	);
};

/**
 * Writes an action down, the newest first.
 *
 * @param log - what was done from that terminal
 * @param entry - the action
 *
 * @returns the log with it
 */
export const logged = (log: readonly Driven[] = [], entry: Driven) =>
	[entry, ...log].slice(0, KEPT);
