/** The font of the names in a diagram, and the height of one of its lines, in pixels. */
export const FONT_SIZE = 11;
export const LINE_HEIGHT = 13;

/** The longest name that is laid out in lines: past it, nobody reads a drawing. */
const MOST_CHARACTERS = 600;

/**
 * How wide the letters of the font of the app are, in hundredths of its size: no DOM
 * here, so no text is measured. What is in none of them is about as wide as an `n`.
 */
const WIDTHS: [width: number, characters: string][] = [
	[25, ' Iijl'],
	[30, "!',.:;\\"],
	[35, '()/[]`ft|'],
	[40, '1r'],
	[45, '-_{}'],
	[50, '"*^'],
	[55, '?JLaksvxyz'],
	[60, '257EFbcdeghnopqu'],
	[65, '#$&+034689<=>BPRSTZ~'],
	[70, 'ADKVXY'],
	[75, 'CGHNOQU'],
	[85, 'w'],
	[90, 'Mm'],
	[100, '%@W'],
];

const WIDTH_OF = new Map(
	WIDTHS.flatMap(([width, characters]) =>
		[...characters].map((character) => [character, width] as const),
	),
);

/** Where the scripts whose characters are as wide as they are tall begin. */
const WIDE_FROM = 11_904;

/**
 * About how wide a text is drawn, in the font of the names of a diagram.
 *
 * @param text - the text
 *
 * @returns its width, in pixels
 */
export const textWidth = (text: string) => {
	let width = 0;

	// an accent takes no room of its own
	for (const character of text.normalize('NFD').replaceAll(/\p{M}/gu, ''))
		width +=
			WIDTH_OF.get(character) ??
			((character.codePointAt(0) ?? 0) >= WIDE_FROM ? 100 : 60);

	return (width * FONT_SIZE) / 100;
};

// a word wider than its line is cut wherever it no longer fits
const cutWord = (word: string, width: number) => {
	const pieces: string[] = [];
	let piece = '';

	for (const character of word) {
		if (piece !== '' && textWidth(piece + character) > width) {
			pieces.push(piece);
			piece = '';
		}

		piece += character;
	}

	return [...pieces, piece];
};

const shorten = (line: string, width: number) => {
	const characters = [...line];

	while (
		characters.length > 0 &&
		textWidth(`${characters.join('')}…`) > width
	)
		characters.pop();

	return `${characters.join('').trimEnd()}…`;
};

/**
 * Lays a text out in lines of a width: by its words, and inside of one only when it does
 * not fit in a line by itself. The lines the text brings are kept.
 *
 * @param text - the text
 * @param width - the width of a line, in pixels
 * @param most - how many lines there is room for; what is past them ends in an ellipsis
 *
 * @returns the lines, none for a text with nothing in it
 */
export const wrapText = (
	text: string,
	width: number,
	most = Number.POSITIVE_INFINITY,
): string[] => {
	const lines: string[] = [];

	for (const row of text.slice(0, MOST_CHARACTERS).split(/\r?\n/u)) {
		let line = '';

		for (const word of row.split(/\s+/u).filter(Boolean)) {
			const joined = line === '' ? word : `${line} ${word}`;

			if (textWidth(joined) <= width) {
				line = joined;
				continue;
			}

			if (line !== '') lines.push(line);

			const pieces = cutWord(word, width);

			line = pieces.pop() ?? '';
			lines.push(...pieces);
		}

		if (line !== '') lines.push(line);
	}

	if (lines.length <= most) return lines;

	const shown = lines.slice(0, Math.max(1, most));
	const last = shown.pop() ?? '';

	return [...shown, shorten(last, width)];
};
