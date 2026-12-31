import { type EditorConfig } from '../../ipc/ipc.model.ts';

type TidyOptions = Pick<
	EditorConfig,
	'insertFinalNewline' | 'trimFinalNewlines' | 'trimTrailingWhitespace'
>;

/** Files where the spaces at the end of a line say something. */
const SPACES_MATTER = /\.(?:diff|markdown|md|mdx|patch)$/iu;

/** Files of rows: a space is of a cell, and an empty line may be one of its lines. */
const ROWS = /\.(?:csv|tab|tsv)$/iu;

/**
 * A text as it is written to its file, by what the settings ask for. The line of the
 * cursor is left as it is: whoever writes may be about to go on in it.
 *
 * @param text - the text
 * @param options - what is done to it
 * @param where - the file it is of
 * @param where.path - its path
 * @param where.line - the line of the cursor, from 1, when there is one
 *
 * @returns the text to write
 */
export const tidied = (
	text: string,
	options: TidyOptions,
	{ line, path }: { path: string; line?: number },
) => {
	const isTrimmed =
		options.trimTrailingWhitespace && !SPACES_MATTER.test(path);

	if (
		text === '' ||
		ROWS.test(path) ||
		!(isTrimmed || options.trimFinalNewlines || options.insertFinalNewline)
	)
		return text;

	const end = text.includes('\r\n') ? '\r\n' : '\n';
	const lines = text.split(/\r?\n/u);
	const kept = line === undefined ? -1 : line - 1;

	if (isTrimmed)
		for (const [index, content] of lines.entries())
			if (index !== kept) lines[index] = content.trimEnd();

	if (options.trimFinalNewlines) {
		// one break at the end is the end of the last line, not an empty one
		while (
			lines.length > 2 &&
			lines.at(-1) === '' &&
			lines.at(-2) === '' &&
			lines.length - 1 > kept
		)
			lines.pop();
	}

	if (options.insertFinalNewline && lines.at(-1) !== '') lines.push('');

	return lines.join(end);
};
