/* What the app writes where the person writes, made safe to be pasted. */

/** All that is no text, but for tabs and line breaks. */
// eslint-disable-next-line no-control-regex, regexp/no-control-character
const CONTROL = /[\u0000-\u0008\v\f\u000e-\u001f\u007f-\u009f]/gu;

/**
 * A text as it can be left written in a terminal without being sent. It comes from
 * files and their names, which anyone may have written: with an escape in it, it could
 * end the paste and go on as if it was typed.
 *
 * @param text - the text
 * @param isBracketed - whether the program tells a pasted text from a typed one; one
 * that does not would send what is before each line break
 *
 * @returns the text with nothing but text, in one line when it has to be
 */
export const insertedText = (text: string, isBracketed: boolean) => {
	const safe = text.replaceAll(CONTROL, '');

	if (isBracketed) return safe;

	const line = safe
		.split(/[\n\r]+/u)
		.map((part) => part.trim())
		.filter(Boolean)
		.join(' ');

	return safe.endsWith(' ') ? `${line} ` : line;
};
