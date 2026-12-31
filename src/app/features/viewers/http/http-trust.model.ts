import { sha256 } from './sha256.ts';

/*
 * A `.http` file may run code and read files of this machine once it is sent. The first
 * time one that does is run, the person is asked; and again when it says something else
 * that they did not write here.
 */

/**
 * What does more than ask: a script, a line `< file` in a body, or a `.proto` that is
 * read (`# @proto`). A message of Socket.IO may have `ack` before it. It is looked for in
 * the text itself, so that nothing depends on how a request is read. A blank is one for
 * the core or for the browser: they do not agree on all of them (U+0085, U+FEFF).
 */
const DANGEROUS =
	/^[\s\p{White_Space}]*(?:(?:ack[\s\p{White_Space}]*)?<[\s\p{White_Space}]+\S|[<>][\s\p{White_Space}]*\{%|(?:#|\/\/)[\s\p{White_Space}]*@proto\b)/u;

/**
 * What tells a file that runs code, or sends files, from any other. It is of the whole
 * text: where a request goes, and what its variables say, decide what leaves this
 * machine as much as its code does.
 *
 * @param text - the text of the file
 *
 * @returns a mark; nothing when it only asks
 */
export const trustMark = (text: string) =>
	text.split(/[\n\r]/u).some((line) => DANGEROUS.test(line))
		? sha256(text)
		: null;

/** The marks of the files that are trusted, by their paths. */
export type Trusted = Readonly<Partial<Record<string, string>>>;

/**
 * Whether a file may be run with no question.
 *
 * @param trusted - what is trusted
 * @param path - the file
 * @param text - its text
 *
 * @returns whether it only asks, or it says what was trusted
 */
export const isTrusted = (trusted: Trusted, path: string, text: string) => {
	const mark = trustMark(text);

	return mark === null || trusted[path] === mark;
};

/**
 * Keeps the trust of a file that the person changes here: what they write is theirs.
 *
 * @param trusted - what is trusted
 * @param path - the file
 * @param before - what it said
 * @param after - what it says now
 *
 * @returns what is trusted now
 */
export const carryTrust = (
	trusted: Trusted,
	path: string,
	before: string,
	after: string,
): Trusted => {
	const mark = trustMark(after);

	// one that ran nothing until now gets its first code: it is asked for once
	if (mark === null || trusted[path] === mark) return trusted;
	if (trustMark(before) === null || !isTrusted(trusted, path, before))
		return trusted;

	return { ...trusted, [path]: mark };
};
