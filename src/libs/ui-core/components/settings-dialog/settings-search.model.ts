import { type SettingsEntry } from './SettingsDialog.tsx';

/** A text as it is compared: with no accents, and in one case. */
const plain = (text: string) =>
	text
		.normalize('NFD')
		.replaceAll(/\p{Diacritic}/gu, '')
		.toLowerCase();

/**
 * The options that have every word that was written, in their name, in the name of their
 * category or in the other words for them. The ones that have them in their name go first.
 *
 * @param entries - the options
 * @param query - what was written
 * @param sectionName - the name of each category, by its id
 *
 * @returns the options found; none for nothing written
 */
export const searchSettings = (
	entries: readonly SettingsEntry[],
	query: string,
	sectionName: (id: string) => string,
): SettingsEntry[] => {
	const words = plain(query).split(/\s+/u).filter(Boolean);

	if (words.length === 0) return [];

	return entries
		.flatMap((entry) => {
			const label = plain(entry.label);
			const all = plain(
				[
					entry.label,
					sectionName(entry.section),
					...(entry.keywords ?? []),
				].join(' '),
			);

			if (!words.every((word) => all.includes(word))) return [];

			const rank = label.startsWith(words[0]!)
				? 0
				: words.every((word) => label.includes(word))
					? 1
					: 2;

			return [{ entry, rank }];
		})
		.toSorted((one, other) => one.rank - other.rank)
		.map(({ entry }) => entry);
};
