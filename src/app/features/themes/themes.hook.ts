import { toast, useTheme } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useRef } from 'react';
import { ipc } from '../../ipc/ipc.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { configAtom } from '../../store/config.store.ts';
import { takeOff, tryOn, wearThemes } from './theme-sheet.ts';
import {
	badThemesAtom,
	wearThemeAtom,
	chosenThemesAtom,
	editedThemeAtom,
	loadThemesAtom,
	OLED,
	themesAtom,
	themesReadAtom,
	triedThemeAtom,
	wornThemesAtom,
} from './themes.store.ts';

/**
 * Paints the app with the themes the person chose, or with the one they are trying on
 * or editing. It is used once, by the layout.
 */
export const useAppThemes = () => {
	const texts = useAppTexts().themes;
	const isReady = useAtomValue(configAtom) !== null;
	const isRead = useAtomValue(themesReadAtom);
	const load = useSetAtom(loadThemesAtom);
	const choose = useSetAtom(wearThemeAtom);
	const themes = useAtomValue(themesAtom);
	const worn = useAtomValue(wornThemesAtom);
	const chosen = useAtomValue(chosenThemesAtom);
	const tried = useAtomValue(triedThemeAtom);
	const edited = useAtomValue(editedThemeAtom);
	const bad = useAtomValue(badThemesAtom);
	const { pureBlack, resolvedTheme } = useTheme();
	const wasBlack = useRef(pureBlack);
	const isKnown = (id: string) => !id || themes.some((one) => one.id === id);
	// a theme saved from another window, or left in the folder since it was read
	const isMissing = !isKnown(chosen.dark) || !isKnown(chosen.light);

	useEffect(() => {
		if (isReady) void load();
	}, [isReady, isMissing, load]);

	// another window saved its settings: a theme may have been written or changed there
	useEffect(() => {
		if (!isReady) return undefined;

		const listening = ipc().onConfigChanged(() => void load());

		return () => void listening.then((stop) => stop());
	}, [isReady, load]);

	useEffect(() => {
		// until the settings and the folder are read, the page keeps what it started with
		if (!isReady || !isRead) return undefined;

		if (edited) tryOn({ isBlack: false, theme: edited, type: edited.type });
		else if (tried)
			tryOn({
				isBlack: tried.id === OLED,
				theme: themes.find(({ id }) => id === tried.id),
				type: tried.type,
			});
		else {
			wearThemes(worn);

			return undefined;
		}

		return takeOff;
		// the theme of the page is in it: when it changes, what is tried on is put again
	}, [isReady, isRead, edited, tried, themes, worn, resolvedTheme]);

	// the switch of the kit turns the black on: a theme over it would hide it
	useEffect(() => {
		if (pureBlack && !wasBlack.current && chosen.dark)
			void choose({ id: OLED, type: 'dark' });

		wasBlack.current = pureBlack;
	}, [pureBlack, chosen.dark, choose]);

	useEffect(() => {
		if (bad.length > 0)
			toast(texts.unreadable(bad.join(', ')), { tone: 'warning' });
	}, [bad, texts]);
};
