/*
 * What of a text are words to be checked. What is written for a machine is not: links,
 * paths, names of files, codes, hashes, acronyms. A name made of several words
 * (`readFile`, `read_file`) is checked by each.
 */

/** A word, where it is. */
export interface Word {
	from: number;
	to: number;
	/** As it is looked for: with the accents and the apostrophe a dictionary has. */
	word: string;
}

/** The shortest word that is checked, and the shortest part of a name. */
const SHORTEST = 3;
const SHORTEST_PART = 4;

/** The most of a text that is read at once. */
export const MOST_TEXT = 40_000;

/** The longest that is read as something written: past it, it is data. */
const LONGEST = 120;

/** What is code in the middle of prose, and what a comment says of the code. */
const ASIDE =
	/`[^\n`]{1,200}`|\{\{[^\n}]{0,200}\}\}|\$\{[^\n}]{0,200}\}|@(?:link|param|prop|property|see|template|typeParam)[\t ]{1,4}(?:\{[^\n}]{0,200}\}[\t ]{1,4})?[\w$.[\]]{1,80}/gu;

/** What goes together: with its bars, its dots and its hyphens. */
const PIECE = /[^\s"()*,;<>[\]`{|}«»“”]+/gu;

/** What starts something that is not a word: a tag, a variable, an option, a mark. */
const SIGNED = /^(?:[#$%&:]|--?[a-z])/iu;

/** `./a`, `~/a`, `/usr`, `C:\a`. */
const PATH = /^(?:[a-z]:|~|\.{1,2})?[/\\]/iu;

/** `a.ts`, `this.name`. */
const DOTTED = /[\d\p{L}_]\.[\d\p{L}_]/u;

const ESCAPE = /\\(?:u[\da-f]{4}|[a-z])/giu;

const WORD = /[\p{L}\p{M}][\p{L}\p{M}'_’]*/gu;

/** `HTML`, `URLs`: an acronym. */
const ACRONYM = /^\p{Lu}+s?$/u;

/** The parts of a name: of `readHTMLFile`, `read` and `File`. */
const PARTS = /\p{Lu}?[\p{Ll}\p{M}]+/gu;

const CLOSING = new Set(['_', "'", '’']);

const isName = (word: string) =>
	word.includes('_') || /\p{Ll}\p{Lu}/u.test(word);

const blank = (text: string) => ' '.repeat(text.length);

/** Whether what is together was written for a machine. */
const isForMachine = (piece: string) =>
	piece.length > LONGEST ||
	piece.includes('://') ||
	piece.includes('@') ||
	/\d/u.test(piece) ||
	SIGNED.test(piece) ||
	PATH.test(piece) ||
	DOTTED.test(piece) ||
	// `uno/dos` is two words; `a/b/c`, a path
	piece.split(/[/\\]/u).length > 2;

/** A word without what closes a quote, or an emphasis, after it. */
const bareOf = (word: string) => {
	let end = word.length;

	while (CLOSING.has(word[end - 1]!)) end -= 1;

	return word.slice(0, end);
};

/**
 * The words of a text that can be checked.
 *
 * @param text - the text
 * @param at - where it starts in the whole one
 *
 * @returns the words, in their order
 */
export const wordsIn = (text: string, at = 0): Word[] => {
	// what is skipped keeps its room: the others are where they were
	const read = text.slice(0, MOST_TEXT).replaceAll(ASIDE, blank);
	const found: Word[] = [];
	const add = (from: number, written: string, shortest: number) => {
		if (written.length < shortest || ACRONYM.test(written)) return;

		found.push({
			from,
			to: from + written.length,
			word: written.normalize('NFC').replaceAll('’', "'"),
		});
	};

	for (const { 0: piece, index } of read.matchAll(PIECE)) {
		if (isForMachine(piece)) continue;

		for (const { 0: whole, index: inside } of piece
			.replaceAll(ESCAPE, blank)
			.matchAll(WORD)) {
			const from = at + index + inside;
			const word = bareOf(whole);

			if (isName(word))
				for (const { 0: part, index: place } of word.matchAll(PARTS))
					add(from + place, part, SHORTEST_PART);
			else add(from, word, SHORTEST);
		}
	}

	return found;
};

/** Where spelling is checked, each by its own switch. */
export type SpellingPlace = 'agents' | 'code' | 'commit' | 'prose';

const PROSE = /\.(?:adoc|asciidoc|markdown|md|mdx|rst|text|txt)$/iu;

/** What is data, or what a machine wrote: its words are not anybody's. */
const DATA = new Set(['csv', 'diff', 'log']);

/**
 * How a file is checked: whole, or only its comments and its texts.
 *
 * @param path - the path of the file
 * @param language - its language, once it is known
 *
 * @returns the place its switch is for; nothing for one that is not checked
 */
export const spellingPlaceOf = (
	path: string,
	language: string | undefined,
): 'code' | 'prose' | undefined => {
	if (language === 'markdown' || PROSE.test(path)) return 'prose';

	return language === undefined || DATA.has(language) ? undefined : 'code';
};

/** A word as it is compared with the ones that are right. */
export const plainWord = (word: string) =>
	word.normalize('NFC').toLocaleLowerCase();
