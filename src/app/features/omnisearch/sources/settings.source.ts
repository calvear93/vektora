import { type SectionId } from '../../settings/sections.model.ts';
import {
	type IconName,
	type IconTileColor,
	type SettingsSection,
	type UiTexts,
} from '#libs/ui-core';
import { type AppTexts } from '../../../i18n/en.ts';
import { settingEntries } from '../../settings/settings-index.ts';
import { type SearchItem } from '../omnisearch.model.ts';

/** What the search needs of a category of the settings. */
export type SectionLook = Pick<
	SettingsSection,
	'icon' | 'id' | 'label' | 'tabs' | 'tile'
>;

/**
 * The settings: the window, each of its categories, and each option in them.
 *
 * @param sections - the categories
 * @param texts - the texts of the app
 * @param kit - the texts of the settings of the kit
 * @param keys - the shortcut of the settings
 * @param open - opens the settings, on a category and an option of it
 *
 * @returns the settings
 */
export const settingItems = (
	sections: readonly SectionLook[],
	texts: AppTexts,
	kit: UiTexts['settings'],
	keys: string | undefined,
	open: (section?: SectionId, option?: string) => void,
): SearchItem[] => {
	const { commands, quick, search } = texts;
	const item = (
		id: string,
		label: string,
		look: { color: IconTileColor; icon: IconName },
		more: Partial<SearchItem> & Pick<SearchItem, 'run'>,
	): SearchItem => ({
		...look,
		id,
		action: search.actions.open,
		kind: 'setting',
		label,
		scope: 'settings',
		...more,
	});
	const looks = new Map(
		sections.map((section) => [
			section.id,
			{
				color: section.tile ?? ('orange' as const),
				icon: section.icon,
				label: section.label,
				tabs: section.tabs,
			},
		]),
	);

	return [
		item(
			'settings',
			commands.openSettings,
			{ color: 'graphite', icon: 'settings' },
			{ keys, run: () => open() },
		),
		...sections.map(({ id, label }) => {
			const { color, icon } = looks.get(id)!;

			return item(
				`settings:${id}`,
				quick.settingsOf(label),
				{ color, icon },
				{ name: label, run: () => open(id as SectionId) },
			);
		}),
		...settingEntries(texts, kit).flatMap(
			({ keywords, label, section, tab }) => {
				const look = looks.get(section);

				// a shortcut has the name of its action, which is what is looked
				// for here; the settings find it in their own search
				return look && section !== 'keyboard'
					? [
							item(
								`settings:${section}:${label}`,
								label,
								{ color: look.color, icon: look.icon },
								{
									detail: [
										look.label,
										look.tabs?.find(({ id }) => id === tab)
											?.label,
									]
										.filter(Boolean)
										.join(' › '),
									keywords,
									run: () => open(section, label),
								},
							),
						]
					: [];
			},
		),
	];
};
