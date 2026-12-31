import { useThemeDraft } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { VEKTORA_DARK, VEKTORA_LIGHT, VEKTORA_OLED } from './own-looks.ts';
import { type ThemeType } from './theme.model.ts';
import {
	draftThemesAtom,
	OLED,
	OWN,
	personalThemesAtom,
	themesAtom,
} from './themes.store.ts';

/**
 * The themes there are for the light, or for the dark, and the one that is chosen.
 *
 * @param type - for which of them
 *
 * @returns the themes, the chosen one, and whether it is one of the person
 */
export const useThemeChoice = (type: ThemeType) => {
	const themes = useAtomValue(themesAtom);
	const personal = useAtomValue(personalThemesAtom);
	const chosen = useAtomValue(draftThemesAtom)[type];
	const { pureBlack } = useThemeDraft();
	const own = {
		id: OWN,
		theme: type === 'dark' ? VEKTORA_DARK : VEKTORA_LIGHT,
	};
	const options = [
		own,
		...(type === 'dark' ? [{ id: OLED, theme: VEKTORA_OLED }] : []),
		...themes
			.filter((one) => one.type === type)
			.map((theme) => ({ id: theme.id, theme })),
	];
	const isBlack = type === 'dark' && pureBlack && !chosen;
	const current =
		options.find(({ id }) => id === (isBlack ? OLED : chosen)) ?? own;

	return {
		current,
		isPersonal: personal.some(({ id }) => id === current.id),
		options,
	};
};
