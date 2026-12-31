/*
 * Reads the line that is written at the prompt of a shell: the command the cursor is in
 * and the words of it, as that shell would tell them apart.
 */
import { type ShellKind } from '../../drop/drop.model.ts';

/** The command being written, up to the cursor. */
export interface Written {
	/** The words before the one being written, as the program would get them. */
	words: string[];
	/** The word being written, with no quotes; empty after a space. */
	word: string;
	/** The same, as it is on the screen: what is erased to write another. */
	raw: string;
}

/** What puts an end to a command, for each shell. */
const ENDS: Record<ShellKind, string> = {
	cmd: '&|',
	posix: ';&|(',
	powershell: ';&|({',
	wsl: ';&|(',
};

/** What has the next character taken as it is. */
const ESCAPES: Record<ShellKind, string> = {
	cmd: '^',
	posix: '\\',
	powershell: '`',
	wsl: '\\',
};

/** Leaves out what is given to variables before a command: `A=1 npm test`, `$x = git`. */
const withoutValues = (words: string[], shell: ShellKind) => {
	if (shell === 'powershell')
		return words[1] === '=' && words[0].startsWith('$')
			? words.slice(2)
			: words;
	if (shell === 'cmd') return words;

	const first = words.findIndex((word) => !/^[a-z_]\w*=/iu.test(word));

	return first === -1 ? [] : words.slice(first);
};

/**
 * The words of the command the cursor is in.
 *
 * @param line - what is written, up to the cursor
 * @param shell - the shell that reads it
 *
 * @returns the command, up to the cursor
 */
export const readLine = (line: string, shell: ShellKind): Written => {
	const quotes = shell === 'cmd' ? '"' : `"'`;
	let words: string[] = [];
	let word = '';
	let start = 0;
	let hasWord = false;
	let quote = '';

	const end = (at: number) => {
		if (hasWord) words.push(word);
		word = '';
		hasWord = false;
		start = at + 1;
	};

	for (let at = 0; at < line.length; at++) {
		const one = line[at];
		const isLiteral =
			quote === "'" || (quote === '"' && shell === 'cmd');

		if (one === ESCAPES[shell] && !isLiteral && at + 1 < line.length) {
			word += line[++at];
			hasWord = true;
		} else if (quote) {
			if (one === quote) quote = '';
			else word += one;
		} else if (quotes.includes(one)) {
			quote = one;
			hasWord = true;
		} else if (/\s/u.test(one)) end(at);
		else if (ENDS[shell].includes(one)) {
			end(at);
			words = [];
		} else {
			word += one;
			hasWord = true;
		}
	}

	return {
		raw: line.slice(start),
		word,
		words: withoutValues(words, shell),
	};
};

/** What each shell reads as a word of one piece, with no quotes. */
const BARE: Record<ShellKind, RegExp> = {
	cmd: /^[^\s"%&()<>^|]+$/u,
	posix: /^[\w%+,\-./:=@~]+$/u,
	powershell: /^(?![#<>@])[^\s"#$&'(),;<>`{|}‘’‚‛“”„]+$/u,
	wsl: /^[\w%+,\-./:=@~]+$/u,
};

/**
 * Whether a word can be written so that the shell reads only a word. `cmd` has no way to
 * write a quote inside of quotes, nor to keep a `%` from being a variable: a name of a
 * project with one could end the quotes, and what comes after would be run.
 *
 * @param text - the word
 * @param shell - the shell
 *
 * @returns whether it can
 */
export const isWritable = (text: string, shell: ShellKind) =>
	!/[\n\r]/u.test(text) && (shell !== 'cmd' || !/["%]/u.test(text));

/**
 * A word as it is written in a shell: in quotes when it would be read as something else.
 *
 * @param text - the word
 * @param shell - the shell
 *
 * @returns what to write; nothing when there is no safe way (`isWritable`)
 */
export const quoted = (text: string, shell: ShellKind) => {
	if (!isWritable(text, shell)) return undefined;
	if (BARE[shell].test(text)) return text;
	if (shell === 'cmd') return `"${text}"`;
	if (shell === 'powershell')
		return `'${text.replaceAll(/['‘’‚‛]/gu, '$&$&')}'`;

	// in quotes it would not be the home folder any more
	const [home] = /^~\//u.exec(text) ?? [''];
	const rest = text.slice(home.length).replaceAll("'", String.raw`'\''`);

	return `${home}'${rest}'`;
};

/** What erases a character, for a shell. */
const ERASE = '\u007F';

/**
 * The keys that write a word in the place of the one being written.
 *
 * @param raw - the word being written, as it is on the screen
 * @param text - what to write, as the shell reads it
 *
 * @returns the keys
 */
export const keysFor = (raw: string, text: string) =>
	text.startsWith(raw)
		? text.slice(raw.length)
		: ERASE.repeat([...raw].length) + text;
