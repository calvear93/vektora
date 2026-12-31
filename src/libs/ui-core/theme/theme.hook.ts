import { useSyncExternalStore } from 'react';
import {
	getThemeDraft,
	getThemeSnapshot,
	setAccent,
	setContrast,
	setDensity,
	setMotion,
	setPureBlack,
	setReducedTransparency,
	setTextSize,
	setTheme,
	setUnderlineLinks,
	subscribeTheme,
	type ThemeSnapshot,
} from './theme.store.ts';

const useSnapshot = (read: () => ThemeSnapshot) => {
	const {
		accent,
		contrast,
		density,
		highContrast,
		motion,
		pureBlack,
		reducedMotion,
		reducedTransparency,
		resolvedTheme,
		system,
		textSize,
		theme,
		underlineLinks,
	} = useSyncExternalStore(subscribeTheme, read);

	return {
		accent,
		contrast,
		density,
		highContrast,
		motion,
		pureBlack,
		reducedMotion,
		reducedTransparency,
		resolvedTheme,
		setAccent,
		setContrast,
		setDensity,
		setMotion,
		setPureBlack,
		setReducedTransparency,
		setTextSize,
		setTheme,
		setUnderlineLinks,
		system,
		textSize,
		theme,
		underlineLinks,
	};
};

/**
 * How the page looks and behaves for this person, and the functions that choose it:
 * the theme and whether its dark is a pure black, the accent, the contrast, how much it moves, the
 * size of its text and whether its links are always underlined. Each choice applies at once and is remembered in the
 * browser; theme, contrast and motion follow the system until one is made (`system`
 * says what it asks for).
 *
 * @example
 * ```tsx
 * const { theme, resolvedTheme, setTheme } = useTheme();
 *
 * <button onClick={() => setTheme('dark')}>Dark</button>
 * ```
 *
 * @returns each preference, what is applied, what the system asks for, and the setters
 */
export const useTheme = () => useSnapshot(getThemeSnapshot);

/**
 * The same for the settings that hold what is chosen until it is applied: it tells what
 * was chosen, while the page stays as it is. With nothing held, it is what `useTheme` gives.
 *
 * @returns each preference as it was chosen, and the setters
 */
export const useThemeDraft = () => useSnapshot(getThemeDraft);
