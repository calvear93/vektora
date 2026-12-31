import { type SettingEntry } from './settings-index.ts';

/** Whether a place is the one an option keeps, is in it, or holds it. */
const isOf = (key: string, place: string) =>
	key === place || place.startsWith(`${key}.`) || key.startsWith(`${place}.`);

/** What the storage of the kit calls each option, by the mark of its key. */
export const LOOK_KEYS: Readonly<Record<string, string>> = {
	'ui.accent': '@accent',
	'ui.black': '@pureBlack',
	'ui.contrast': '@contrast',
	'ui.density': '@density',
	'ui.links': '@underlineLinks',
	'ui.material': '@reducedTransparency',
	'ui.motion': '@motion',
	'ui.text': '@textSize',
	'ui.theme': '@theme',
};

/** A change that waits to be applied, as the list of them tells it. */
export interface PendingChange {
	id: string;
	/** The option. */
	label: string;
	/** The category it is in; nothing for a place no option is of. */
	section?: string;
	/** The part of that category. */
	tab?: string;
	/** What of it is changed: places of the settings, or keys of the kit. */
	places: string[];
}

/**
 * The changes that wait, by the name of their option. Places of one option are one
 * change; a place that no option tells of goes by itself.
 *
 * @param places - what is changed: a place of the settings, or a key of the kit
 * @param entries - every option there is
 *
 * @returns the changes, in the order of the places
 */
export const pendingChanges = (
	places: readonly string[],
	entries: readonly SettingEntry[],
): PendingChange[] => {
	const found = new Map<string, PendingChange>();

	for (const place of places) {
		const key = LOOK_KEYS[place] ?? place;
		const entry = entries.find(({ keys, places: own }) =>
			[...(keys ?? []), ...(own ?? [])].some((one) => isOf(one, key)),
		);
		const change = entry
			? {
					id: `${entry.section}:${entry.label}`,
					label: entry.label,
					places: [place],
					section: entry.section,
					tab: entry.tab,
				}
			: { id: place, label: place, places: [place] };
		const known = found.get(change.id);

		if (known) known.places.push(place);
		else found.set(change.id, change);
	}

	return [...found.values()];
};
