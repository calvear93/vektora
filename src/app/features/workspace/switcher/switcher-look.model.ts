import { type WindowConfig } from '../../../ipc/ipc.model.ts';

/** How the switcher draws the tabs: tiles, a list, only icons, or a list with a preview. */
export const SWITCHER_STYLES = ['tiles', 'list', 'icons', 'preview'] as const;
export const SWITCHER_ICONS = ['small', 'medium', 'large'] as const;

/** How the switcher of tabs looks. */
export interface SwitcherLook {
	/** Whether it says what each tab is at. */
	doing: boolean;
	/** Whether it says the folder of each tab. */
	folder: boolean;
	icon: (typeof SWITCHER_ICONS)[number];
	style: (typeof SWITCHER_STYLES)[number];
}

const oneOf = <Value extends string>(
	values: readonly Value[],
	written: string | undefined,
	usual: Value,
) => values.find((value) => value === written) ?? usual;

/**
 * How the switcher looks, by what the settings say: what they do not name well is as it
 * comes.
 *
 * @param written - what the settings say
 *
 * @returns its look
 */
export const readSwitcher = (
	written: Partial<WindowConfig['switcher']> | undefined,
): SwitcherLook => ({
	doing: written?.doing ?? true,
	folder: written?.folder ?? true,
	icon: oneOf(SWITCHER_ICONS, written?.icon, 'medium'),
	style: oneOf(SWITCHER_STYLES, written?.style, 'tiles'),
});

/**
 * How many tabs an arrow goes past: the ones at the sides go to the next one, and up and
 * down go to the row beside.
 *
 * @param key - the key
 * @param tops - where each tab starts, from the top
 *
 * @returns the step; nothing for another key
 */
export const stepOf = (key: string, tops: readonly number[]) => {
	const inRow = tops.filter((top) => top === tops[0]).length;
	// one row alone has none beside it: up and down go along it
	const row = inRow === tops.length ? 1 : inRow;

	return {
		ArrowDown: row,
		ArrowLeft: -1,
		ArrowRight: 1,
		ArrowUp: -row,
	}[key];
};
