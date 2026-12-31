/*
 * Letters in the place of an icon: they are kept as one more value of it, so they go
 * wherever the icon of a tab goes.
 */

const MARK = 'letters:';

/** The most letters that fit where an icon does. */
export const MAX_LETTERS = 3;

/** What takes no room, or would turn what is around it. */
const HIDDEN = /[\p{C}\p{Z}]/gu;

/** Each letter as it is read: an accent or a sign made of parts is one. */
const lettersIn = (text: string) =>
	[...new Intl.Segmenter().segment(text.replaceAll(HIDDEN, ''))].map(
		({ segment }) => segment,
	);

/**
 * The icon that some letters are.
 *
 * @param text - what the person wrote
 *
 * @returns the value to keep; nothing with no letter in it
 */
export const iconOfLetters = (text: string): string | undefined => {
	const letters = lettersIn(text).slice(0, MAX_LETTERS).join('');

	return letters ? MARK + letters : undefined;
};

/**
 * The letters of an icon, when it is made of them. What a file says is not trusted: no
 * more of it is drawn than fits.
 *
 * @param icon - the icon that was kept
 *
 * @returns the letters; nothing for an icon of the kit, or for none
 */
export const lettersOf = (icon: string | undefined): string | undefined =>
	icon?.startsWith(MARK)
		? iconOfLetters(icon.slice(MARK.length))?.slice(MARK.length)
		: undefined;
