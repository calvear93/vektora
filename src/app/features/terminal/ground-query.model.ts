/**
 * What is answered to a program that asks the colour of the ground of the terminal
 * (`OSC 11;?`): how one tells whether it is on light or on dark, as Claude does with
 * its theme `auto`. A terminal that paints no ground of its own, for the material of
 * the window to show, would answer black: here it says the ground of the app.
 *
 * @param data - what follows `11;`
 * @param ground - the ground that is seen, as `#rrggbb`
 *
 * @returns the answer to write to the program; nothing when it asked something else
 */
export const groundAnswer = (data: string, ground: string) => {
	const parts =
		/^#(?<red>[\da-f]{2})(?<green>[\da-f]{2})(?<blue>[\da-f]{2})$/iu.exec(
			ground,
		)?.groups;

	if (data !== '?' || !parts) return undefined;

	// each part twice: the sixteen bits the answer is said in
	const wide = (part: string) => `${part}${part}`.toLowerCase();

	return `\u001B]11;rgb:${wide(parts.red)}/${wide(parts.green)}/${wide(parts.blue)}\u001B\\`;
};
