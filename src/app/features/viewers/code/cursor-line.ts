/** Where the cursor of each file that is being written was last told, from line 1. */
const lines = new Map<string, number>();

/**
 * Keeps the line the cursor of a file is in: what is done to its text when it is saved
 * leaves it alone.
 *
 * @param path - the file
 * @param line - the line, from 1; `null` once its editor is gone
 */
export const keepCursorLine = (path: string, line: number | null) => {
	if (line === null) lines.delete(path);
	else lines.set(path, line);
};

/**
 * The line the cursor of a file is in.
 *
 * @param path - the file
 *
 * @returns the line, from 1; nothing when none is being written
 */
export const cursorLineOf = (path: string) => lines.get(path);
