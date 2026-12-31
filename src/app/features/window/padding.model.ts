/** The room around what a terminal or an agent writes when nothing says: in pixels. */
export const DEFAULT_PADDING = 8;

/** The least and the most the person can ask for. */
export const PADDING_RANGE = { max: 32, min: 0, step: 2 } as const;

/**
 * The room the settings ask for around what is worked on, kept within its range.
 *
 * @param value - what the settings hold
 *
 * @returns a room of the range, the usual one for what is no number
 */
export const readPadding = (value: unknown) => {
	if (typeof value !== 'number' || !Number.isFinite(value))
		return DEFAULT_PADDING;

	return Math.min(
		PADDING_RANGE.max,
		Math.max(PADDING_RANGE.min, Math.round(value)),
	);
};
