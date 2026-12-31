import { useLocale } from '#libs/ui-core';
import { useEffect, useState } from 'react';

/** What a program, a subcommand or an option is for: `git switch`, `git commit --amend`. */
export type Words = Readonly<Record<string, string>>;

const NONE: Words = {};
const LANGUAGES: Readonly<Record<string, () => Promise<Words>>> = {
	en: async () => (await import('./words.en.ts')).WORDS_EN,
	es: async () => (await import('./words.es.ts')).WORDS_ES,
};

/**
 * What the things of each program are for, in the language of the person, once it is
 * read. What is not in it is told as the data of the program says it, in English.
 *
 * @returns the texts
 */
export const useWords = () => {
	const [language = 'en'] = useLocale().locale.split('-');
	const [words, setWords] = useState<Words>(NONE);

	useEffect(() => {
		let isHere = true;

		void (LANGUAGES[language] ?? LANGUAGES.en)().then((read) => {
			if (isHere) setWords(read);
		});

		return () => {
			isHere = false;
		};
	}, [language]);

	return words;
};
