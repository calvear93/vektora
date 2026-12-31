/** How a piece of text is drawn, as a terminal would. */
export interface AnsiStyle {
	/** Its ground: one of the sixteen colours of the theme, or a colour of its own. */
	background?: number | string;
	color?: number | string;
	isBold?: boolean;
	isDim?: boolean;
	isInverse?: boolean;
	isItalic?: boolean;
	isUnderlined?: boolean;
}

export interface AnsiPiece {
	style: AnsiStyle;
	text: string;
}

/** What a program says to a terminal: `ESC [ … letter`, a title or a link, or a key. */
const SEQUENCE =
	// eslint-disable-next-line no-control-regex, unicorn/escape-case, regexp/no-control-character, regexp/no-obscure-range -- it is what is looked for
	/\u001b(?:\[(?<codes>[\d:;<=>?]*)[ -/]*(?<letter>[@-~])|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|[@-Z\\^_])/gu;

const hex = (parts: readonly number[]) =>
	`#${parts
		.map((part) =>
			Math.min(255, part || 0)
				.toString(16)
				.padStart(2, '0'),
		)
		.join('')}`;

/** How strong each colour of the cube of six is. */
const levelOf = (at: number) => (at === 0 ? 0 : 55 + at * 40);

/** A colour of the 256: the first sixteen are of the theme. */
const indexed = (index: number): number | string => {
	if (index < 16) return index;

	const grey = 8 + (index - 232) * 10;
	const cube = index - 16;

	return hex(
		index >= 232
			? [grey, grey, grey]
			: [
					levelOf(Math.floor(cube / 36)),
					levelOf(Math.floor(cube / 6) % 6),
					levelOf(cube % 6),
				],
	);
};

/** The colour that follows a 38 or a 48, and how many codes it took. */
const longColor = (codes: readonly number[]) => {
	if (codes[0] === 5) return { color: indexed(codes[1] ?? 0), taken: 2 };
	if (codes[0] === 2) return { color: hex(codes.slice(1, 4)), taken: 4 };

	return { color: undefined, taken: 0 };
};

/** What each code changes of the look; the colours are read apart. */
const CODES: Readonly<Partial<Record<number, AnsiStyle>>> = {
	1: { isBold: true },
	2: { isDim: true },
	3: { isItalic: true },
	4: { isUnderlined: true },
	7: { isInverse: true },
	22: { isBold: false, isDim: false },
	23: { isItalic: false },
	24: { isUnderlined: false },
	27: { isInverse: false },
	39: { color: undefined },
	49: { background: undefined },
};

/** A code that is one of the sixteen colours: of the text, or of its ground. */
const shortColor = (code: number): AnsiStyle | undefined => {
	const decade = Math.floor(code / 10);
	const color = (code % 10) + (decade > 4 ? 8 : 0);

	if (code % 10 > 7) return undefined;
	if (decade === 3 || decade === 9) return { color };

	return decade === 4 || decade === 10 ? { background: color } : undefined;
};

const restyle = (before: AnsiStyle, codes: readonly number[]): AnsiStyle => {
	let style = before;

	for (let at = 0; at < codes.length; at += 1) {
		const code = codes[at];

		if (code === 38 || code === 48) {
			const { color, taken } = longColor(codes.slice(at + 1));

			style = {
				...style,
				[code === 38 ? 'color' : 'background']: color,
			};
			at += taken;
		} else
			style =
				code === 0
					? {}
					: { ...style, ...CODES[code], ...shortColor(code) };
	}

	return style;
};

/**
 * Leaves a line a program wrote over, as a bar that advances does, as it was left.
 *
 * @param text - what it wrote
 *
 * @returns what is left of it
 */
export const settleText = (text: string) =>
	text
		.split('\n')
		.map((line) => {
			let end = line.length;

			while (end > 0 && line[end - 1] === '\r') end -= 1;

			return line.slice(line.lastIndexOf('\r', end - 1) + 1, end);
		})
		.join('\n');

/**
 * Reads what a program wrote for a terminal: its text in pieces of one look. What moves
 * the cursor is left out.
 *
 * @param text - what it wrote
 *
 * @returns its pieces
 */
export const readAnsi = (text: string): AnsiPiece[] => {
	const settled = settleText(text);
	const pieces: AnsiPiece[] = [];
	let style: AnsiStyle = {};
	let from = 0;
	const put = (to: number) => {
		if (to > from) pieces.push({ style, text: settled.slice(from, to) });
	};

	for (const found of settled.matchAll(SEQUENCE)) {
		put(found.index);
		from = found.index + found[0].length;
		if (found.groups?.letter === 'm')
			style = restyle(
				style,
				(found.groups.codes || '0').split(/[:;]/u).map(Number),
			);
	}
	put(settled.length);

	return pieces;
};
