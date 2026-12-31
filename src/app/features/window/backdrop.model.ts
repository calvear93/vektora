/** How see-through the material of the window is when nothing says: of 100. */
export const DEFAULT_TRANSPARENCY = 40;

/** The least and the most the person can ask for: text stays readable at both. */
export const TRANSPARENCY_RANGE = { max: 90, min: 10, step: 5 } as const;

/** How much of the colour of the app covers the material, by what it is under: of 100. */
export interface BackdropCover {
	/** The bars around what is worked on. */
	bars: number;
	/** Terminals and the workspace: text is read there, so they cover more. */
	content: number;
	/** The toasts, which are read too. */
	toasts: number;
}

/**
 * The transparency the settings ask for, kept within what can be read.
 *
 * @param value - what the settings hold
 *
 * @returns a transparency of the range, the usual one for what is no number
 */
export const readTransparency = (value: unknown) => {
	if (typeof value !== 'number' || !Number.isFinite(value))
		return DEFAULT_TRANSPARENCY;

	return Math.min(
		TRANSPARENCY_RANGE.max,
		Math.max(TRANSPARENCY_RANGE.min, Math.round(value)),
	);
};

/**
 * How much the app covers its material for a transparency: the bars let through all
 * that is asked, and what is read half of it.
 *
 * @param transparency - how see-through the window is asked to be, of 100
 *
 * @returns the cover of each part
 */
export const backdropCover = (transparency: unknown): BackdropCover => {
	const through = readTransparency(transparency);
	const half = 100 - Math.round(through / 2);

	return { bars: 100 - through, content: half, toasts: half };
};

/**
 * Whether terminals and the workspace are made of the material too: asked for, and
 * the window is of one.
 *
 * @param applied - the material the window was made of (`none`, `mica`, `acrylic`)
 * @param wanted - whether the settings ask for it
 *
 * @returns whether what is worked on lets the material through
 */
export const isContentBackdrop = (
	applied: string | undefined,
	wanted: boolean,
) => wanted && applied !== undefined && applied !== 'none';

/** How see-through a menu is until the person says so: of 100. */
export const DEFAULT_MENU_TRANSPARENCY = 28;

/** From a solid menu to the clearest its text is still read on. */
export const MENU_TRANSPARENCY_RANGE = { max: 60, min: 0, step: 2 } as const;

/**
 * The transparency the settings ask for the menus, kept within what can be read.
 *
 * @param value - what the settings hold
 *
 * @returns a transparency of the range, the usual one for what is no number
 */
export const readMenuTransparency = (value: unknown) =>
	typeof value === 'number' && Number.isFinite(value)
		? Math.min(
				MENU_TRANSPARENCY_RANGE.max,
				Math.max(MENU_TRANSPARENCY_RANGE.min, Math.round(value)),
			)
		: DEFAULT_MENU_TRANSPARENCY;
