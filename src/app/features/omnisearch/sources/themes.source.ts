import { type AppTexts } from '../../../i18n/en.ts';
import { type AppTheme } from '../../themes/theme.model.ts';
import { OLED, OWN, type ThemeChoice } from '../../themes/themes.store.ts';
import { type SearchItem } from '../omnisearch.model.ts';

export interface ThemeSources {
	/** The look the app has now. */
	current: ThemeChoice;
	texts: AppTexts;
	themes: readonly AppTheme[];
}

export interface ThemeHandlers {
	change: (choice: ThemeChoice) => void;
	/** Shows the app with a theme; none gives it its own back. */
	tryOn: (choice: null | ThemeChoice) => void;
}

/**
 * The colour themes, to change to one: the app is seen in each while the keys are on
 * it.
 *
 * @param sources - the themes there are, and the one in use
 * @param handlers - what tries on and what chooses
 *
 * @returns the themes, the dark ones first when the app is dark
 */
export const themeItems = (
	{ current, texts, themes }: ThemeSources,
	{ change, tryOn }: ThemeHandlers,
): SearchItem[] => {
	const { of, types } = texts.themes;
	const choices: Array<ThemeChoice & { name: string }> = [
		{ id: OWN, name: 'Vektora', type: 'dark' },
		{ id: OLED, name: 'OLED', type: 'dark' },
		{ id: OWN, name: 'Vektora', type: 'light' },
		...themes,
	];

	return choices
		.toSorted(
			(one, other) =>
				Number(other.type === current.type) -
				Number(one.type === current.type),
		)
		.map(({ id, name, type }) => {
			const isCurrent = id === current.id && type === current.type;

			return {
				id: `theme:${type}:${id}`,
				action: texts.search.actions.use,
				color: 'purple',
				detail: of[type],
				icon: type === 'dark' ? 'moon' : 'sun',
				isCurrent,
				keywords: ['theme', 'tema', types[type]],
				kind: 'theme',
				label: name,
				run: () => change({ id, type }),
				scope: 'commands',
				tryOn: () => {
					tryOn({ id, type });

					return () => tryOn(null);
				},
			} satisfies SearchItem;
		});
};
