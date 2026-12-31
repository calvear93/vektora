import { getLocale, subscribeLocale } from '#libs/ui-core';
import { useSyncExternalStore } from 'react';
import { type AppTexts } from './en.ts';

/**
 * The languages the app speaks, by the language of a locale. Each is read when it is
 * the one in use: the other never weighs on the start.
 */
const LANGUAGES: Readonly<Record<string, () => Promise<AppTexts>>> = {
	en: () => import('./en.ts').then((texts) => texts.APP_TEXTS_EN),
	es: () => import('./es.ts').then((texts) => texts.APP_TEXTS_ES),
};

const loaded = new Map<string, AppTexts>();
const listeners = new Set<() => void>();

/** The last texts that were shown: the ones there are while others are read. */
let shown: AppTexts | undefined;

/** The language of a locale; English for one the app does not speak. */
const languageOf = (locale: string) => {
	const [language = ''] = locale.split('-');

	return language in LANGUAGES ? language : 'en';
};

/**
 * Reads the texts of a language, once. The app waits for the ones of its language before
 * it draws anything; a language chosen later is shown when it has come.
 *
 * @param locale - the locale whose language is wanted; the one in use, by default
 */
export const loadAppTexts = async (locale: string = getLocale()) => {
	const language = languageOf(locale);

	if (!loaded.has(language))
		loaded.set(language, await LANGUAGES[language]!());

	for (const listener of listeners) listener();
};

/**
 * The texts of the app as they are now, for what is said out of a component: what a
 * store tells when something goes wrong.
 *
 * @returns the texts
 */
export const appTexts = (): AppTexts => {
	shown = loaded.get(languageOf(getLocale())) ?? shown;

	if (!shown)
		throw new Error('the texts of the app are asked before they are read');

	return shown;
};

const subscribe = (listener: () => void) => {
	const stop = subscribeLocale(listener);

	listeners.add(listener);

	return () => {
		stop();
		listeners.delete(listener);
	};
};

// a language that is chosen is read, and who shows texts is told when it has come
subscribeLocale(() => void loadAppTexts());

/**
 * The texts of the app in the language the person chose; English for one the app does
 * not speak.
 *
 * @returns the texts
 */
export const useAppTexts = (): AppTexts =>
	useSyncExternalStore(subscribe, appTexts);
