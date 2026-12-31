/** The most a program can put in the clipboard, in characters of base64. */
const LONGEST = 1_400_000;

/**
 * The text a program asks to be put in the clipboard (OSC 52). It is also how one that
 * draws its own selection, as Claude does, copies it. What asks to read the clipboard
 * is not answered: any program could see what the person copied elsewhere.
 *
 * @param data - what follows `52;`: which clipboard, and the text in base64
 *
 * @returns the text; nothing when it asks for something else, or cannot be read
 */
export const clipboardText = (data: string) => {
	const at = data.indexOf(';');
	const encoded = data.slice(at + 1);

	if (at === -1 || encoded === '' || encoded === '?') return undefined;
	if (encoded.length > LONGEST) return undefined;

	try {
		const bytes = Uint8Array.from(
			atob(encoded),
			(character) => character.codePointAt(0) ?? 0,
		);

		return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		return undefined;
	}
};
