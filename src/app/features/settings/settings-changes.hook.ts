import { type SettingsSection, useConfirm, useThemeDraft } from '#libs/ui-core';
import { atom, useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import {
	draftConfigAtom,
	configInfoAtom,
	updateDraftAtom,
} from '../../store/config.store.ts';
import { settingsOpenAtom } from '../settings/settings-draft.store.ts';
import { isChangedAt, withDefaults } from './settings-changes.model.ts';
import { type SettingEntry } from './settings-index.ts';

/** What the options of the kit are before anything is chosen, by the mark of their key. */
const THEME = {
	'@accent': null,
	'@contrast': null,
	'@density': 'normal',
	'@motion': null,
	'@pureBlack': false,
	'@reducedTransparency': false,
	'@textSize': 'normal',
	'@theme': 'auto',
	'@underlineLinks': false,
} as const;

type ThemeKey = keyof typeof THEME;

const isThemeKey = (key: string): key is ThemeKey => key in THEME;

/** The settings and how they came, while their window is open: closed, nobody asks. */
const openConfigAtom = atom((get) => {
	if (!get(settingsOpenAtom)) return null;

	const config = get(draftConfigAtom);
	const defaults = get(configInfoAtom)?.defaults;

	return config && defaults ? { config, defaults } : null;
});

/**
 * Tells each section of the settings which of its options are not as they came, and how
 * to put them back.
 *
 * @param sections - the sections
 * @param entries - every option there is
 *
 * @returns the sections, with that
 */
export const useSettingsChanges = (
	sections: readonly SettingsSection[],
	entries: readonly SettingEntry[],
): SettingsSection[] => {
	const texts = useAppTexts().settings;
	const held = useAtomValue(openConfigAtom);
	const theme = useThemeDraft();
	const confirm = useConfirm();
	const updateConfig = useSetAtom(updateDraftAtom);

	if (!held) return [...sections];

	const { config, defaults } = held;
	const isChanged = (key: string) =>
		isThemeKey(key)
			? theme[key.slice(1) as keyof typeof theme] !== THEME[key]
			: isChangedAt(config, defaults, key);
	const themeBack: Record<ThemeKey, () => void> = {
		'@accent': () => theme.setAccent(THEME['@accent']),
		'@contrast': () => theme.setContrast(THEME['@contrast']),
		'@density': () => theme.setDensity(THEME['@density']),
		'@motion': () => theme.setMotion(THEME['@motion']),
		'@pureBlack': () => theme.setPureBlack(THEME['@pureBlack']),
		'@reducedTransparency': () =>
			theme.setReducedTransparency(THEME['@reducedTransparency']),
		'@textSize': () => theme.setTextSize(THEME['@textSize']),
		'@theme': () => theme.setTheme(THEME['@theme']),
		'@underlineLinks': () =>
			theme.setUnderlineLinks(THEME['@underlineLinks']),
	};

	return sections.map((section) => {
		const changed = entries.filter(
			({ keys, section: id }) =>
				id === section.id && keys?.some(isChanged),
		);

		if (changed.length === 0) return section;

		const putBack = (keys: readonly string[]) => {
			for (const key of keys) if (isThemeKey(key)) themeBack[key]();

			return updateConfig((current) =>
				withDefaults(
					current,
					defaults,
					keys.filter((key) => !isThemeKey(key)),
				),
			);
		};
		const reset = async () => {
			const isSure = await confirm({
				confirmLabel: texts.resetSection,
				message: texts.resetMessage(
					changed.map(({ label }) => label).join(', '),
				),
				title: texts.resetTitle(section.label),
			});

			if (!isSure) return;

			await putBack(changed.flatMap((entry) => entry.keys ?? []));
		};

		return {
			...section,
			changed: new Set(changed.map(({ label }) => label)),
			onReset: () => void reset(),
			onResetOption: (label) =>
				void putBack(
					changed
						.filter((entry) => entry.label === label)
						.flatMap((entry) => entry.keys ?? []),
				),
		};
	});
};
