import { getThemeSnapshot } from '#libs/ui-core';
import { type AppTheme } from './theme.model.ts';
import { themeSheet } from './theme-tokens.model.ts';

/*
 * Puts the colours of the themes in use on the page. The sheet is kept in the browser
 * too: `public/ui-theme-init.js` puts it back before the first paint of the next run,
 * so a page never flashes the colours of the app before the ones that were chosen.
 */

/** Where the sheet is kept, and the element that holds it (`ui-theme-init.js`). */
const STORAGE_KEY = 'vektora.palette';
const ELEMENT_ID = 'app-palette';

/** A short name for a sheet, so what follows the theme knows that it is another. */
const nameOf = (sheet: string) => {
	let hash = 5381;

	for (const letter of sheet)
		hash = Math.trunc((hash * 33) ^ letter.codePointAt(0)!) >>> 0;

	return hash.toString(36);
};

const put = (sheet: string) => {
	const root = document.documentElement;
	const name = sheet && nameOf(sheet);

	if ((root.dataset.palette ?? '') === name) return;

	let element = document.getElementById(ELEMENT_ID);

	if (!element) {
		element = document.createElement('style');
		element.id = ELEMENT_ID;
		document.head.append(element);
	}

	element.textContent = sheet;

	// said last: who hears it reads the colours at once
	if (sheet) root.dataset.palette = name;
	else delete root.dataset.palette;
};

/**
 * Paints the app with the themes in use, and remembers it for the next start.
 *
 * @param themes - the themes of the light and of the dark; none for the app's own
 */
export const wearThemes = (themes: readonly AppTheme[]) => {
	const sheet = themeSheet(themes);

	put(sheet);

	try {
		if (sheet) localStorage.setItem(STORAGE_KEY, sheet);
		else localStorage.removeItem(STORAGE_KEY);
	} catch {
		// a browser that keeps nothing: the next run starts with the app's own
	}
};

/** What is tried on: a theme, or one of the looks of the app itself. */
export interface Trial {
	isBlack: boolean;
	theme: AppTheme | undefined;
	type: AppTheme['type'];
}

/**
 * Paints the app with a theme for a moment, whatever the person had chosen, without
 * keeping anything.
 *
 * @param trial - the theme
 */
export const tryOn = ({ isBlack, theme, type }: Trial) => {
	const { dataset } = document.documentElement;

	dataset.theme = type;
	if (isBlack) dataset.dark = 'black';
	else delete dataset.dark;
	put(themeSheet(theme ? [theme] : []));
};

/** Gives the page its own theme back, after something was tried on. */
export const takeOff = () => {
	const { dataset } = document.documentElement;
	const { pureBlack, resolvedTheme } = getThemeSnapshot();

	dataset.theme = resolvedTheme;
	if (pureBlack && resolvedTheme === 'dark') dataset.dark = 'black';
	else delete dataset.dark;
};
