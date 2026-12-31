import { ipc } from '../../ipc/ipc.ts';
import { type SpellingLanguage } from '../../ipc/ipc.model.ts';

/*
 * What is known of each word, so that it is asked for once: whether it is in a dictionary,
 * and what is offered in its place. The dictionaries do not change while the app runs.
 */

/** The most words that are kept known; past it, it starts again. */
const KEPT = 50_000;

/** The most words the core is asked for at once. */
const ASKED = 2000;

const wrong = new Map<string, Map<string, boolean>>();
const offered = new Map<string, Promise<readonly string[]>>();
/** What was offered, for who cannot wait. */
const ready = new Map<string, readonly string[]>();

const nameOf = (languages: readonly SpellingLanguage[]) =>
	languages.toSorted().join();

const wordsOf = (languages: readonly SpellingLanguage[]) => {
	const name = nameOf(languages);
	const known = wrong.get(name);

	if (known && known.size < KEPT) return known;

	const made = new Map<string, boolean>();

	wrong.set(name, made);

	return made;
};

/**
 * Whether a word is in none of the dictionaries.
 *
 * @param word - the word
 * @param languages - the languages it may be in
 *
 * @returns whether it is; nothing while it is not known
 */
export const isWrong = (word: string, languages: readonly SpellingLanguage[]) =>
	wordsOf(languages).get(word);

/**
 * Asks for the words that are not known yet.
 *
 * @param words - the words
 * @param languages - the languages they may be in
 *
 * @returns whether there was something new to know
 */
export const learnWords = async (
	words: readonly string[],
	languages: readonly SpellingLanguage[],
): Promise<boolean> => {
	const known = wordsOf(languages);
	const fresh = [...new Set(words)]
		.filter((word) => !known.has(word))
		.slice(0, ASKED);

	if (fresh.length === 0) return false;

	try {
		const found = new Set(await ipc().spelling.check(fresh, languages));

		for (const word of fresh) known.set(word, found.has(word));

		return true;
	} catch {
		// nothing is marked for want of a dictionary
		return false;
	}
};

/**
 * What a word may have meant.
 *
 * @param word - the word
 * @param languages - the languages it may be in
 *
 * @returns the words, the nearest first
 */
export const suggestionsOf = (
	word: string,
	languages: readonly SpellingLanguage[],
): Promise<readonly string[]> => {
	const name = `${nameOf(languages)}:${word}`;
	const known = offered.get(name);

	if (known) return known;
	if (offered.size > 500) {
		offered.clear();
		ready.clear();
	}

	const asked = ipc()
		.spelling.suggest(word, languages)
		.then(
			(found) => {
				ready.set(name, found);

				return found;
			},
			() => {
				offered.delete(name);

				return [];
			},
		);

	offered.set(name, asked);

	return asked;
};

/**
 * What a word may have meant, when it was asked for before.
 *
 * @param word - the word
 * @param languages - the languages it may be in
 *
 * @returns the words; nothing while they are not known
 */
export const knownSuggestions = (
	word: string,
	languages: readonly SpellingLanguage[],
) => ready.get(`${nameOf(languages)}:${word}`);
