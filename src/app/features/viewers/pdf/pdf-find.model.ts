/** A piece of the text of a page, as the document gives it. */
export interface TextPiece {
	hasEOL: boolean;
	str: string;
}

/** The text of a page, and where each of its pieces starts in it. */
export interface PageText {
	starts: number[];
	/** The text to look in: with no accents nor capitals, and as long as it is. */
	text: string;
}

/** A place where what is looked for is. */
export interface PdfMatch {
	from: number;
	/** The page, from 0. */
	page: number;
	to: number;
}

/** The most matches that are gone through: past them, a word says nothing. */
export const MOST_MATCHES = 2000;

/**
 * A text without accents nor capitals, letter by letter: it is as long as it was, so a
 * place in it is a place in the other.
 *
 * @param text - the text
 *
 * @returns the same one, to be compared
 */
export const foldText = (text: string) =>
	[...text]
		.map((letter) => {
			const plain = letter.normalize('NFD')[0].toLowerCase();

			return letter.length === 1 && plain.length === 1 ? plain : letter;
		})
		.join('');

/**
 * The text of a page as one: a line that ends is a space.
 *
 * @param pieces - its pieces
 *
 * @returns its text, and where each piece starts
 */
export const readPage = (pieces: readonly TextPiece[]): PageText => {
	const starts: number[] = [];
	let text = '';

	for (const { hasEOL, str } of pieces) {
		starts.push(text.length);
		text += str;
		if (hasEOL) text += ' ';
	}

	return { starts, text: foldText(text).replaceAll(/\s/gu, ' ') };
};

/**
 * Where a text is in a page.
 *
 * @param page - the page, from 0
 * @param held - its text
 * @param query - what is looked for
 *
 * @returns each place, in order
 */
export const findIn = (
	page: number,
	{ text }: PageText,
	query: string,
): PdfMatch[] => {
	const wanted = foldText(query.trim()).replaceAll(/\s+/gu, ' ');
	const found: PdfMatch[] = [];

	if (!wanted) return found;

	for (
		let from = text.indexOf(wanted);
		from !== -1 && found.length < MOST_MATCHES;
		from = text.indexOf(wanted, from + wanted.length)
	)
		found.push({ from, page, to: from + wanted.length });

	return found;
};

/**
 * What of each piece a place of a page takes: a match may go over several.
 *
 * @param held - the text of the page
 * @param match - the place
 * @param lengths - how long each piece is
 *
 * @returns the pieces, and from where to where in each
 */
export const piecesOf = (
	{ starts }: Pick<PageText, 'starts'>,
	{ from, to }: Pick<PdfMatch, 'from' | 'to'>,
	lengths: readonly number[],
) =>
	starts.flatMap((start, index) => {
		const first = Math.max(from - start, 0);
		const last = Math.min(to - start, lengths[index] ?? 0);

		return first < last ? [{ from: first, index, to: last }] : [];
	});
