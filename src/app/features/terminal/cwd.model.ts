/*
 * Where a shell says it is. A shell tells its terminal the folder it is in with an
 * escape sequence, when its prompt is set up to: OSC 7 (a file URL, the usual one) or
 * OSC 9;9 (a plain path, the one of Windows shells).
 */

/**
 * The folder of an OSC 7 sequence.
 *
 * @param data - what follows `7;`: `file://host/path`
 *
 * @returns the folder; nothing when it is not one
 */
/** The names WSL gives its folders: they look like a network, and are this machine. */
const LOCAL_HOSTS = new Set(['wsl$', 'wsl.localhost']);

/** `\\\\?\\C:\\` and `\\\\.\\C:\\`: other ways to write a folder of a local drive. */
const LOCAL_DEVICE = /^[/\\]{2}[.?][/\\][a-z]:/iu;

/**
 * A folder, when it is one of this machine. What a terminal prints can name any
 * folder, and going to one on another machine hands it the login of the person: a
 * network folder is not followed, nor a path with control characters in it.
 *
 * @param path - the folder a terminal named
 *
 * @returns the folder; nothing when it is not a local one
 */
export const localFolder = (path: string | undefined) => {
	const hasControls = [...(path ?? '')].some(
		(character) => (character.codePointAt(0) ?? 0) < 32,
	);

	if (!path || hasControls) return undefined;

	const share = /^[/\\]{2}(?<host>[^/\\]*)/u.exec(path)?.groups;

	if (
		share &&
		!LOCAL_HOSTS.has(share.host.toLowerCase()) &&
		!LOCAL_DEVICE.test(path)
	)
		return undefined;

	return path;
};

export const folderOfUrl = (data: string) => {
	if (!data.startsWith('file://')) return undefined;

	try {
		const path = decodeURIComponent(new URL(data).pathname);

		// a Windows drive comes as /C:/folder
		return localFolder(/^\/[a-z]:/iu.test(path) ? path.slice(1) : path);
	} catch {
		return undefined;
	}
};

/**
 * The folder of an OSC 9 sequence, when it is the one that tells it (`9;9;path`).
 *
 * @param data - what follows `9;`
 *
 * @returns the folder; nothing when the sequence is another one (a notification)
 */
export const folderOfNotice = (data: string) => {
	if (!data.startsWith('9;')) return undefined;

	const path = data.slice(2).replace(/^"(?<inner>.*)"$/u, '$<inner>');

	return localFolder(path);
};

/**
 * The folder a window title names, for the shells that put it there and nowhere
 * else: Git Bash titles its window `MINGW64:/c/Users/me`.
 *
 * @param title - the title of the window
 *
 * @returns the folder; nothing when the title is not one
 */
export const folderOfTitle = (title: string) => {
	const path = /^(?:CLANG|MINGW|MSYS|UCRT)\w*:(?<path>\/.*)$/u.exec(title)
		?.groups?.path;

	if (!path) return undefined;

	// /c/Users/me is C:/Users/me
	const drive = /^\/(?<letter>[a-z])(?<rest>\/.*)?$/iu.exec(path)?.groups;

	return drive
		? `${drive.letter.toUpperCase()}:${drive.rest ?? '/'}`
		: undefined;
};
