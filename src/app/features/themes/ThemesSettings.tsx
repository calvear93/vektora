import { Button, SettingsGroup, SettingsRow, useTheme } from '#libs/ui-core';
import { useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { boardAtom } from '../board/boards.store.ts';
import { useThemeChoice } from './theme-choice.hook.ts';
import { ThemeSample } from './ThemeSample.tsx';
import styles from './themes.module.css';

/**
 * The colour themes in use, and the way to the window where they are chosen.
 *
 * @returns the settings of the themes
 */
export const ThemesSettings = () => {
	const texts = useAppTexts().themes;
	const { highContrast } = useTheme();
	const setBoard = useSetAtom(boardAtom);
	const light = useThemeChoice('light').current.theme;
	const dark = useThemeChoice('dark').current.theme;

	return (
		<SettingsGroup>
			<SettingsRow
				group
				hint={highContrast ? texts.contrastHint : texts.rowHint}
				label={texts.title}
			>
				<span className={styles.inUse}>
					{[light, dark].map((theme) => (
						<span key={theme.type}>
							<ThemeSample look={theme} />
							<span className={styles.name}>{theme.name}</span>
						</span>
					))}
				</span>
				<Button
					icon='palette'
					// over the settings, which are there again when it closes
					onClick={() => setBoard('themes')}
					size='sm'
					variant='outlined'
				>
					{texts.choose}
				</Button>
			</SettingsRow>
		</SettingsGroup>
	);
};
