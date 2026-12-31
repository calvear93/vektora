import { getThemeSnapshot, setPureBlack, setTheme } from '#libs/ui-core';
import { atom } from 'jotai';
import { configAtom, updateConfigAtom } from '../../store/config.store.ts';
import { changeThemeAtom } from '../themes/themes.store.ts';
import { type ImportRow, withValues } from './vscode-import.model.ts';

/** Whether what VS Code has is on show, to choose what is taken. */
export const vscodeImportAtom = atom(false);

/**
 * Takes some settings of VS Code, all at once.
 *
 * @returns what puts back the ones there were, and only those
 */
export const takeSettingsAtom = atom(
	null,
	async (get, set, rows: readonly ImportRow[]) => {
		const before = get(configAtom);
		const plain = rows.filter(({ theme }) => !theme);
		const theme = rows.find((row) => row.theme)?.theme;
		const { pureBlack, theme: preference } = getThemeSnapshot();

		await set(updateConfigAtom, (current) =>
			withValues(
				current,
				plain.map(({ id, next }) => ({ id, value: next })),
			),
		);
		if (theme)
			await set(changeThemeAtom, { id: theme.id, type: theme.type });

		return async () => {
			await set(updateConfigAtom, (current) =>
				withValues(current, [
					...plain.map(({ id, now }) => ({ id, value: now })),
					...(theme && before
						? [
								{
									id:
										theme.type === 'dark'
											? 'window.themeDark'
											: 'window.themeLight',
									value: before.window[
										theme.type === 'dark'
											? 'themeDark'
											: 'themeLight'
									],
								},
							]
						: []),
				]),
			);
			if (!theme) return;

			setTheme(preference);
			setPureBlack(pureBlack);
		};
	},
);
