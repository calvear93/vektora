/** The kinds of image a terminal keeps as a file, the one most worth keeping first. */
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

/**
 * The image to take from what the clipboard holds, told by the types it offers. Text
 * wins: what was copied as text (a cell of a sheet, which comes with its picture too)
 * is pasted as text, as always.
 *
 * @param types - the types the clipboard offers (`text/plain`, `image/png`…)
 *
 * @returns the type of the image to keep, or `null` when text is pasted
 */
export const imageTypeOf = (types: readonly string[]) => {
	if (types.includes('text/plain')) return null;

	return IMAGE_TYPES.find((type) => types.includes(type)) ?? null;
};

/** Whether a command runs a shell of WSL, where the disks of Windows are under /mnt. */
const isWsl = (command: string) =>
	/(?:^|[/\\])wsl(?:\.exe)?$/iu.test(command.trim());

/**
 * A path as the shell of a terminal takes it when typed: in quotes when it has
 * spaces, and as WSL sees a path of Windows.
 *
 * @param path - the path of the file, as the system gives it
 * @param command - what the terminal runs
 *
 * @returns what to type in the terminal
 */
export const pathForShell = (path: string, command: string) => {
	const { letter, rest } =
		/^(?<letter>[a-z]):[/\\](?<rest>.*)$/iu.exec(path)?.groups ?? {};
	const seen =
		isWsl(command) && letter
			? `/mnt/${letter.toLowerCase()}/${(rest ?? '').replaceAll('\\', '/')}`
			: path;

	return /\s/u.test(seen) ? `"${seen}"` : seen;
};
