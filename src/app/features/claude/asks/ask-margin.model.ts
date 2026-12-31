/** The room at the sides of what Claude asks, by its name in the settings. */
const ASK_MARGINS: Readonly<Record<string, string | undefined>> = {
	normal: '2rem',
	tight: '0.25rem',
	wide: '7rem',
};

/** The least and the most the person can ask for, in pixels. */
export const ASK_MARGIN_RANGE = { max: 320, min: 0, step: 4 } as const;

/** The room in pixels when nothing says: the usual one. */
const USUAL = 32;

/**
 * The room in pixels the settings ask for, kept within its range.
 *
 * @param value - what the settings hold
 *
 * @returns a room of the range, the usual one for what is no number
 */
export const readAskMargin = (value: unknown) =>
	typeof value === 'number' && Number.isFinite(value)
		? Math.min(
				ASK_MARGIN_RANGE.max,
				Math.max(ASK_MARGIN_RANGE.min, Math.round(value)),
			)
		: USUAL;

/**
 * The room left at the sides of what Claude asks, as the styles take it.
 *
 * @param padding - its name in the settings: `custom` for a number of pixels
 * @param pixels - that number
 *
 * @returns the length
 */
export const askMarginOf = (padding: string | undefined, pixels: unknown) =>
	padding === 'custom'
		? `${readAskMargin(pixels)}px`
		: (ASK_MARGINS[padding ?? 'normal'] ?? '2rem');
