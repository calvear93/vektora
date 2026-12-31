/** A text with no accents and in one case, to be compared. */
const plain = (text: string) =>
	text
		.normalize('NFD')
		.replaceAll(/\p{Diacritic}/gu, '')
		.toLowerCase();

/**
 * Whether a name has every word that was written.
 *
 * @param name - the name
 * @param query - what was written
 *
 * @returns whether it has them; with nothing written, it does
 */
export const matchesText = (name: string, query: string) =>
	plain(query)
		.split(/\s+/u)
		.every((word) => plain(name).includes(word));
