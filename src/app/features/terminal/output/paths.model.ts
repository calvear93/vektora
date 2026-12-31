/*
 * The files a line of a terminal names: what a compiler, a test or git writes. Only what
 * looks like a path is taken from here; whether it is there is asked to the core.
 */

/** Something of a line that may be a file or a folder. */
export interface WrittenPath {
	/** Where it is in the line, from 0; `to` is the one after it. */
	from: number;
	to: number;
	path: string;
	/** The line it tells, from 1. */
	line?: number;
}

/** No line of a program is this long, and a file on one line is. */
const MOST = 4000;

/** What a path is made of when it is not in quotes; folders in brackets are of the web. */
const PART = String.raw`(?:[^\s"'()*,:;<>?[\]\u0060{|}│┃▌▎]|\[[\w\-.]+\]|\([\w\-.]+\)(?=[/\\]))`;

const WHERE = String.raw`(?::(?<row>\d+)(?::\d+)?|\((?<cell>\d+)(?:,\s?\d+)?\))?`;

const WRITTEN = new RegExp(
	[
		// an address is of the links
		String.raw`:\/\/\S+`,
		String.raw`(?<mark>["'\u0060])(?<quoted>[^"'\u0060]{1,400})\k<mark>(?:, line (?<told>\d+))?`,
		String.raw`(?<bare>(?:[a-z]:(?=[/\\]))?${PART}+)${WHERE}`,
	].join('|'),
	'giu',
);

const WITH_LINE = /^(?<path>.+?):(?<row>\d+)(?::\d+)?$/u;

/** A path without the end of the sentence it is in. */
const withoutStop = (path: string) => {
	let end = path.length;

	while (end > 0 && '.…!'.includes(path[end - 1]!)) end -= 1;

	return path.slice(0, end);
};

/** What names a file by itself: it ends as one, or it is one of the usual with no end. */
const NAME =
	/\.[a-z]\w{0,11}$|^(?:\.\w[\w\-.]*|dockerfile|gemfile|justfile|license|makefile|procfile|readme)$/iu;

const isPath = (path: string) =>
	// the name of another machine: it is not asked for
	!/^[/\\]{2}/u.test(path) &&
	/[\p{L}\p{N}]/u.test(path) &&
	(/[/\\]/u.test(path) || NAME.test(path));

/**
 * The paths a line names, with the line of the file when it tells it.
 *
 * @param text - the line
 *
 * @returns what may be a path, in its order
 */
export const pathsIn = (text: string): WrittenPath[] => {
	const found: WrittenPath[] = [];

	for (const match of text.slice(0, MOST).matchAll(WRITTEN)) {
		const { bare, cell, mark, quoted, row, told } = match.groups!;
		let path = quoted ?? bare;

		if (!path) continue;

		let line = told ?? row ?? cell;
		let to = match.index + match[0].length;
		const from = match.index + (mark ? 1 : 0);

		if (quoted) {
			const inside = WITH_LINE.exec(quoted)?.groups;

			to = from + quoted.length;
			if (inside && isPath(inside.path!)) {
				path = inside.path!;
				line = inside.row;
			}
		} else if (!line) {
			// the end of the sentence is not of the file
			const whole = withoutStop(path);

			to -= path.length - whole.length;
			path = whole;
		}
		if (!isPath(path)) continue;

		found.push({
			from,
			path,
			to,
			...(line && Number(line) > 0 && { line: Number(line) }),
		});
	}

	return found;
};
