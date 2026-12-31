import { type FontFamily } from '../../ipc/ipc.model.ts';

/*
 * A font setting is a CSS list of fonts: the first one installed is used, the rest
 * are what it falls back to.
 */

/**
 * The sequences a programming font joins into one glyph, the longest first. A
 * terminal draws each character in its own cell: it has to be told which ones to draw
 * together for the font to join them.
 */
const LIGATURES = [
	'<--',
	'<---',
	'<<-',
	'<-',
	'->',
	'->>',
	'-->',
	'--->',
	'<==',
	'<===',
	'<<=',
	'<=',
	'=>',
	'=>>',
	'==>',
	'===>',
	'>=',
	'>>=',
	'<->',
	'<-->',
	'<=>',
	'<==>',
	'::',
	':::',
	'<~~',
	'</',
	'</>',
	'/>',
	'~~>',
	'==',
	'!=',
	'/=',
	'~=',
	'<>',
	'===',
	'!==',
	'<:',
	':=',
	'*=',
	'<*',
	'<*>',
	'*>',
	'<|',
	'<|>',
	'|>',
	'=:',
	':>',
	'/*',
	'*/',
	'+++',
	'<!--',
	'www',
	'&&',
	'||',
	'??',
	'?.',
	'++',
	'--',
	'//',
	'///',
	'#!',
	'##',
	'###',
].toSorted((one, other) => other.length - one.length);

/**
 * The names of the fonts of a list, without their quotes.
 *
 * @param list - a CSS list of fonts
 *
 * @returns the names, in order
 */
export const fontNames = (list: string) =>
	list
		.split(',')
		.map((name) => name.trim().replaceAll(/^["']|["']$/gu, ''))
		.filter(Boolean);

/**
 * The first font of a list: the one the person chose.
 *
 * @param list - a CSS list of fonts
 *
 * @returns its name; empty for an empty list
 */
export const primaryFont = (list: string) => fontNames(list)[0] ?? '';

/**
 * A list of fonts with another one first. The fonts it had stay behind it, as what it
 * falls back to for the characters it lacks.
 *
 * @param list - a CSS list of fonts
 * @param name - the font to put first
 *
 * @returns the list
 */
export const withPrimaryFont = (list: string, name: string) =>
	[name, ...fontNames(list).filter((other) => other !== name)]
		// a generic family (monospace) is a keyword: quoted, it would be a name
		.map((font) => (/^[-a-z]+$/u.test(font) ? font : `"${font}"`))
		.join(', ');

/**
 * The installed fonts as the options of a select: the monospace ones first, for a
 * terminal needs every character as wide as the next.
 *
 * @param fonts - the fonts installed
 * @param labels - the names of the two groups
 * @param labels.monospace - the name of the group of monospace fonts
 * @param labels.other - the name of the group of the rest
 *
 * @returns the options, in two groups
 */
export const terminalFontOptions = (
	fonts: readonly FontFamily[],
	labels: { monospace: string; other: string },
) => {
	const options = (wanted: boolean) =>
		fonts
			.filter(({ monospace }) => monospace === wanted)
			.map(({ name }) => ({ label: name, value: name }));

	return [
		{ label: labels.monospace, options: options(true) },
		{ label: labels.other, options: options(false) },
	].filter((group) => group.options.length > 0);
};

/**
 * Where the ligatures of a line of text are, for the terminal to draw each as one.
 *
 * @param text - a line of the screen
 *
 * @returns the start and the end (not included) of each
 */
export const ligatureRanges = (text: string) => {
	const ranges: [number, number][] = [];

	for (let at = 0; at < text.length; at++) {
		const ligature = LIGATURES.find((sequence) =>
			text.startsWith(sequence, at),
		);

		if (ligature) {
			ranges.push([at, at + ligature.length]);
			at += ligature.length - 1;
		}
	}

	return ranges;
};
