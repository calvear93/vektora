import { type SettingsSection } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { configInfoAtom } from '../../store/config.store.ts';
import { browserAvailableAtom } from '../browser/browser.store.ts';
import { onDemand } from '../system/on-demand.tsx';
import { partsOf, SECTIONS, type SectionId } from './sections.model.ts';

// the search lists the sections without what they hold
const SectionContent = onDemand(
	async () => (await import('./SectionContent.tsx')).SectionContent,
);

/**
 * The sections the app adds to the settings, with their parts, and what it adds to the
 * ones of the kit. What this window cannot do has no section.
 *
 * @returns the sections, in order
 */
export const useSettingsSections = (): SettingsSection[] => {
	const { keyboard, settings: texts } = useAppTexts();
	const hasPages = useAtomValue(browserAvailableAtom);
	const platform = useAtomValue(configInfoAtom)?.platform;
	const isHere = (id: SectionId) =>
		id === 'links' ? hasPages : id !== 'explorer' || platform !== 'macos';
	const partName = (id: SectionId, part: string) =>
		id === 'keyboard'
			? keyboard.groups[part as keyof typeof keyboard.groups]
			: (
					texts.parts[id as keyof typeof texts.parts] as Record<
						string,
						string
					>
				)[part]!;

	return SECTIONS.filter(({ id }) => isHere(id)).map((section) => {
		const { group, icon, id } = section;
		const parts = partsOf(id);

		return {
			description: texts.sections[id].description,
			group: texts.groups[group],
			icon,
			id,
			label: texts.sections[id].label,
			tile: 'tile' in section ? section.tile : undefined,
			...(parts.length > 0
				? {
						tabs: parts.map((part) => ({
							content: <SectionContent id={id} part={part} />,
							id: part,
							label: partName(id, part),
						})),
					}
				: { content: <SectionContent id={id} /> }),
		};
	});
};
