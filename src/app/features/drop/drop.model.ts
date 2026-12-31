/**
 * What happens with files that are let go over the app, wherever they come from: the
 * file manager of the system or the tree of files. Nothing is ever sent or run by it.
 */
import { windowsShellOf } from '../terminal/newline.model.ts';

/** Where files can be let go, and what is done with them there. */
export type DropPlace =
	/** Written in the terminal of an agent, or added to its message. */
	| { paneId: string; isComposer: boolean; kind: 'agent' }
	/** Written in a field whose words are for an agent. */
	| { kind: 'field' }
	/** Copied into a folder of the tree, or moved to it from the tree itself. */
	| { isMove: boolean; kind: 'folder'; path: string }
	/** Opened, among the tabs or where a document is. */
	| { kind: 'open' }
	/** Written in a terminal, as its shell reads them. */
	| { paneId: string; kind: 'terminal' };

/** The fields whose words are for an agent: a file goes in them as its path. */
export const FILE_FIELD =
	':is(input, textarea)[data-takes-files]:not(:disabled, :read-only)';

/** The most files taken from one drop. */
export const DROP_MAX = 50;

/** What a shell reads a path as. */
export type ShellKind = 'cmd' | 'posix' | 'powershell' | 'wsl';

/**
 * The shell a terminal runs, by its command: what is not known is read as the shells of
 * other systems do.
 *
 * @param command - the command of the terminal
 *
 * @returns its kind
 */
export const shellKind = (command: string): ShellKind =>
	windowsShellOf(command) ??
	(/(?:^|[/\\])(?:wsl|ubuntu\d*|debian|kali)(?:\.exe)?$/iu.test(
		command.trim(),
	)
		? 'wsl'
		: 'posix');

/* everything that is no text: with one of these in its name, what is written would not
   be what the person sees */
const CONTROL =
	// eslint-disable-next-line no-control-regex, regexp/letter-case, regexp/no-control-character
	/[\u0000-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]/u;

/** Whether a path can be written in a terminal as it is read. */
export const isPlainPath = (path: string) => !CONTROL.test(path);

/** A quote inside quotes: they close, it goes on its own, and they open again. */
const QUOTE = String.raw`'\''`;

/** What no shell reads as something else. */
const BARE = /^[\w%+,\-./:=@]+$/u;

/** The path of Windows as the Linux in it finds it. */
const inLinux = (path: string) =>
	path
		.replaceAll('\\', '/')
		.replace(
			/^(?<drive>[a-z]):/iu,
			(_, drive: string) => `/mnt/${drive.toLowerCase()}`,
		);

/**
 * A path as it is written in a shell: in quotes when it has something the shell would
 * read as more than its name.
 *
 * @param path - the whole path
 * @param shell - the shell
 *
 * @returns the path to write
 */
export const quotedPath = (path: string, shell: ShellKind) => {
	const isWindows = /^(?:[a-z]:|\\\\)/iu.test(path);
	const native =
		shell === 'wsl' || !isWindows
			? inLinux(path)
			: path.replaceAll('/', '\\');

	if (shell === 'cmd') {
		// a name of Windows cannot have a quote
		return /^[\w\-.:\\]+$/u.test(native) ? native : `"${native}"`;
	}
	if (shell === 'powershell') {
		// it reads the quotes of a printed page as quotes too
		return /^[\w\-./:\\]+$/u.test(native) && !native.startsWith('-')
			? native
			: // eslint-disable-next-line regexp/letter-case -- another rule asks for the capital
				`'${native.replaceAll(/['\u2018-\u201B]/gu, '$&$&')}'`;
	}

	return BARE.test(native) && !native.startsWith('-')
		? native
		: `'${native.replaceAll("'", QUOTE)}'`;
};

const IMAGES = /\.(?:avif|bmp|gif|jpe?g|png|webp)$/iu;

/** Whether a file is a picture an agent can look at. */
export const isImage = (path: string) => IMAGES.test(path);

/** What is told of the page to know where something is held. */
export interface PlaceSource {
	/** What is dragged, when it comes from the tree of files. */
	own?: string;
	/** Whether the message of an agent is being written in a pane. */
	hasComposer: (paneId: string) => boolean;
	/** What runs in the terminal of a pane; nothing once it ended. */
	kindOf: (paneId: string) => 'agent' | 'terminal' | undefined;
}

/** The element what is held would land on, with the place it is. */
export interface FoundPlace {
	element: HTMLElement;
	place: DropPlace;
}

const parentOf = (path: string) => path.replace(/[/\\][^/\\]+$/u, '');

/**
 * Where files held at an element would go.
 *
 * @param under - the element under the pointer
 * @param source - what is known of the panes, and what is dragged
 *
 * @returns the place and what it is in the page; nothing where they cannot be let go
 */
export const placeUnder = (
	under: Element | null,
	{ hasComposer, kindOf, own }: PlaceSource,
): FoundPlace | undefined => {
	const field = under?.closest<HTMLElement>(FILE_FIELD);

	if (field) return { element: field, place: { kind: 'field' } };

	const tree = under?.closest<HTMLElement>('[role="tree"][data-root]');

	if (tree) {
		const row = under?.closest<HTMLElement>('[data-path]');
		const folder =
			row?.dataset.kind === 'dir'
				? row
				: row &&
					[
						...tree.querySelectorAll<HTMLElement>(
							'[data-kind="dir"]',
						),
					].find(
						({ dataset }) =>
							dataset.path === parentOf(row.dataset.path ?? ''),
					);
		const path =
			folder?.dataset.path ??
			(row && parentOf(row.dataset.path ?? '')) ??
			tree.dataset.root ??
			'';

		// it is there already, or it would go into itself
		if (
			own &&
			(parentOf(own) === path ||
				path === own ||
				path.startsWith(`${own}/`))
		)
			return undefined;

		return {
			element: folder ?? tree,
			place: { isMove: own !== undefined, kind: 'folder', path },
		};
	}

	const strip = under?.closest<HTMLElement>('[role="tablist"]');

	if (strip) return { element: strip, place: { kind: 'open' } };

	const frame = under?.closest<HTMLElement>('[data-pane-frame]');

	if (!frame) return undefined;

	// the terminal under it, where a pane has more than one
	const terminal =
		under?.closest<HTMLElement>('[data-pane]') ??
		frame.querySelector<HTMLElement>('[data-pane]');
	const paneId = terminal?.dataset.pane;

	if (!paneId) return { element: frame, place: { kind: 'open' } };

	const kind = kindOf(paneId);

	if (!kind) return undefined;

	return {
		element: frame,
		place:
			kind === 'agent'
				? { paneId, isComposer: hasComposer(paneId), kind }
				: { paneId, kind },
	};
};
