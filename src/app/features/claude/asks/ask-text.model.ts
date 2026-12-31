/** The smallest and the largest the text of a plan or a question is drawn at, in pixels. */
export const ASK_TEXT_RANGE = { max: 15, min: 12 } as const;

/**
 * The size of the text of what Claude asks: the one of the terminal it is over, so that a
 * plan does not read louder than what is beside it. Within limits: a terminal can be set
 * much smaller or larger than a page of prose is read at.
 *
 * @param terminalSize - the size the terminal is drawn at, in pixels
 *
 * @returns the size of the text, in pixels
 */
export const askTextSize = (terminalSize: number) =>
	Number.isFinite(terminalSize)
		? Math.min(
				ASK_TEXT_RANGE.max,
				Math.max(ASK_TEXT_RANGE.min, Math.round(terminalSize)),
			)
		: 13;
