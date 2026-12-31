/*
 * A colour theme: what the interface, the terminals and the code are painted with. A
 * theme may come from a file of anybody, so nothing of it is trusted: a colour is six
 * digits and nothing more, since it is written into a style sheet.
 */

/** The names of the sixteen colours programs choose from, in their order. */
export const ANSI_NAMES = [
	'black',
	'red',
	'green',
	'yellow',
	'blue',
	'magenta',
	'cyan',
	'white',
	'brightBlack',
	'brightRed',
	'brightGreen',
	'brightYellow',
	'brightBlue',
	'brightMagenta',
	'brightCyan',
	'brightWhite',
] as const;

export type AnsiName = (typeof ANSI_NAMES)[number];

/** The colours of the interface a theme says; the others are worked out from them. */
export const BASE_NAMES = [
	'background',
	'page',
	'surface',
	'foreground',
	'border',
	'accent',
	'success',
	'warning',
	'danger',
	'info',
] as const;

export type BaseName = (typeof BASE_NAMES)[number];

/**
 * The colours of the interface a theme may say: what a solid button is filled with, when
 * it is not its accent, and an accent of its own for each view of the side bars.
 */
export const COLOR_MORE_NAMES = [
	'fill',
	'placeAgents',
	'placeData',
	'placeFiles',
	'placeGit',
	'placeHttp',
] as const;

export type ColorMoreName = (typeof COLOR_MORE_NAMES)[number];

/** The parts of code a theme colours. */
export const SYNTAX_NAMES = [
	'comment',
	'keyword',
	'string',
	'number',
	'type',
	'function',
	'name',
	'meta',
	'invalid',
] as const;

export type SyntaxName = (typeof SYNTAX_NAMES)[number];

/**
 * The parts of code a theme may colour apart. One it does not say takes the colour of
 * another, so a theme that knows nothing of them looks as it always did.
 */
export const SYNTAX_MORE_NAMES = [
	'variable',
	'property',
	'constant',
	'definition',
	'decorator',
	'tag',
	'attribute',
	'operator',
	'punctuation',
	'regexp',
] as const;

export type SyntaxMoreName = (typeof SYNTAX_MORE_NAMES)[number];

/** The part each of them takes its colour from when a theme does not say it. */
export const SYNTAX_FALLBACK: Record<SyntaxMoreName, SyntaxName> = {
	attribute: 'type',
	constant: 'number',
	decorator: 'meta',
	definition: 'function',
	operator: 'meta',
	property: 'name',
	punctuation: 'meta',
	regexp: 'string',
	tag: 'keyword',
	variable: 'function',
};

/** The colours of code of a theme: the parts it always says, and the ones it may. */
export type SyntaxColors = Partial<Record<SyntaxMoreName, string>> &
	Record<SyntaxName, string>;

export type ThemeType = 'dark' | 'light';

/** The colours programs choose from when a theme has none of its own. */
export const ANSI_FALLBACK: Record<ThemeType, Record<AnsiName, string>> = {
	dark: {
		black: '#1f2430',
		blue: '#6ea8ff',
		brightBlack: '#6b7590',
		brightBlue: '#93bfff',
		brightCyan: '#86e1f2',
		brightGreen: '#7fe3a6',
		brightMagenta: '#d8b0f5',
		brightRed: '#ff8f8f',
		brightWhite: '#ffffff',
		brightYellow: '#ffd98a',
		cyan: '#5ccfe6',
		green: '#5fd38d',
		magenta: '#c792ea',
		red: '#ff6b6b',
		white: '#c9d1e0',
		yellow: '#f2c66d',
	},
	light: {
		black: '#1f2430',
		blue: '#2f5bd0',
		brightBlack: '#454c5e',
		brightBlue: '#4169e1',
		brightCyan: '#128fa1',
		brightGreen: '#1f9150',
		brightMagenta: '#a155dd',
		brightRed: '#d9435c',
		brightWhite: '#1f2430',
		brightYellow: '#a17400',
		cyan: '#0d7c8c',
		green: '#1a7f43',
		magenta: '#8b3fc7',
		red: '#c4314b',
		white: '#5b647d',
		yellow: '#8a6100',
	},
};

export interface AppTheme {
	id: string;
	/** The sixteen colours of a terminal. */
	ansi: Record<AnsiName, string>;
	colors: Partial<Record<ColorMoreName, string>> & Record<BaseName, string>;
	name: string;
	syntax: SyntaxColors;
	type: ThemeType;
}

/** The longest name of a theme. */
const NAME_MAX = 60;

/**
 * What the core takes as the name of a file of its folder of themes: a name, never a
 * path. One a person left there may have blanks and capitals.
 */
const ID = /^[\p{L}\p{N}](?:[\p{L}\p{N} \-._]{0,62}[\p{L}\p{N}\-_])?$/u;

const OPAQUE = /^#[\da-f]{6}$/u;

/**
 * Whether a value is a colour a theme can hold.
 *
 * @param value - what a file says
 *
 * @returns true for `#rrggbb`, in lower case
 */
export const isColor = (value: unknown): value is string =>
	typeof value === 'string' && OPAQUE.test(value);

/** Red, green and blue, from 0 to 255. */
type Rgb = readonly [number, number, number];

const rgbOf = (color: string): Rgb => [
	Number.parseInt(color.slice(1, 3), 16),
	Number.parseInt(color.slice(3, 5), 16),
	Number.parseInt(color.slice(5, 7), 16),
];

const hexOf = (rgb: readonly number[]) =>
	`#${rgb
		.map((part) =>
			Math.round(Math.min(255, Math.max(0, part)))
				.toString(16)
				.padStart(2, '0'),
		)
		.join('')}`;

/**
 * A colour some way from one to another.
 *
 * @param from - the first colour
 * @param to - the second
 * @param amount - how far, from 0 to 1
 *
 * @returns the colour in between
 */
export const mix = (from: string, to: string, amount: number) => {
	const target = rgbOf(to);

	return hexOf(
		rgbOf(from).map(
			(part, index) => part + (target[index] - part) * amount,
		),
	);
};

/**
 * A colour as `#rrggbb`: one with an alpha is laid over a ground, as it would be seen.
 *
 * @param value - `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`
 * @param ground - what is under it
 *
 * @returns the colour; nothing when it is not one
 */
export const solid = (value: unknown, ground: string): string | undefined => {
	if (typeof value !== 'string') return undefined;

	const digits = /^#(?<digits>[\da-f]+)$/iu.exec(value.trim())?.groups
		?.digits;

	if (!digits || ![3, 4, 6, 8].includes(digits.length)) return undefined;

	const full = (
		digits.length < 6
			? [...digits].map((digit) => digit + digit).join('')
			: digits
	).toLowerCase();
	const color = `#${full.slice(0, 6)}`;

	return full.length === 8
		? mix(ground, color, Number.parseInt(full.slice(6), 16) / 255)
		: color;
};

const luminance = (color: string) => {
	const [red, green, blue] = rgbOf(color).map((part) => {
		const value = part / 255;

		return value <= 0.04045
			? value / 12.92
			: ((value + 0.055) / 1.055) ** 2.4;
	});

	return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};

/**
 * How well a colour is told from another, as WCAG measures it.
 *
 * @param one - a colour
 * @param other - the other
 *
 * @returns from 1, the same, to 21
 */
export const contrast = (one: string, other: string) => {
	const [dark, light] = [luminance(one), luminance(other)].toSorted(
		(a, b) => a - b,
	);

	return (light + 0.05) / (dark + 0.05);
};

/**
 * Whether a theme with this ground is a dark one.
 *
 * @param background - its ground
 *
 * @returns its type
 */
export const typeOf = (background: string): ThemeType =>
	luminance(background) < 0.18 ? 'dark' : 'light';

/**
 * How colourful a colour is: a grey is no accent.
 *
 * @param color - the colour
 *
 * @returns from 0, a grey, to 1
 */
export const chroma = (color: string) => {
	const parts = rgbOf(color);

	return (Math.max(...parts) - Math.min(...parts)) / 255;
};

/**
 * An id for a theme, from its name: what its file is called.
 *
 * @param name - the name
 * @param taken - the ids there are
 *
 * @returns an id nobody has
 */
export const idFrom = (name: string, taken: readonly string[]) => {
	const words = name
		.normalize('NFD')
		.toLowerCase()
		.replaceAll(/\p{M}/gu, '')
		.match(/[\da-z]+/gu);
	const cut = (words ?? ['theme']).join('-').slice(0, 56);
	const base = cut.endsWith('-') ? cut.slice(0, -1) : cut;
	let id = base;

	for (let count = 2; taken.includes(id); count++) id = `${base}-${count}`;

	return id;
};

const readColors = <Name extends string>(
	value: unknown,
	names: readonly Name[],
): Record<Name, string> | undefined => {
	if (typeof value !== 'object' || value === null) return undefined;

	const given = value as Record<string, unknown>;
	const colors = names.map((name) => {
		const color = given[name];

		return [
			name,
			typeof color === 'string' ? color.toLowerCase() : color,
		] as const;
	});

	return colors.every(([, color]) => isColor(color))
		? (Object.fromEntries(colors) as Record<Name, string>)
		: undefined;
};

/**
 * The colour one of the parts a theme may say has in it: its own, or the one it takes.
 *
 * @param syntax - the colours of code of a theme
 * @param name - the part
 *
 * @returns the colour
 */
export const syntaxColor = (syntax: SyntaxColors, name: SyntaxMoreName) =>
	syntax[name] ?? syntax[SYNTAX_FALLBACK[name]];

/**
 * What a theme may say: what it does. One that is said and is not a colour makes the
 * theme wrong, as any other colour of it would.
 */
const readMore = <Name extends string>(
	value: unknown,
	names: readonly Name[],
): Partial<Record<Name, string>> | undefined => {
	const given = value as Record<string, unknown>;
	const colors: Partial<Record<Name, string>> = {};

	for (const name of names) {
		const said = given[name];
		const color = typeof said === 'string' ? said.toLowerCase() : said;

		if (color === undefined || color === null) continue;
		if (!isColor(color)) return undefined;

		colors[name] = color;
	}

	return colors;
};

/**
 * Reads a theme in the format of the app, trusting nothing of it.
 *
 * @param value - what a file holds
 *
 * @returns the theme; nothing when something is missing, or is not a colour
 */
export const readTheme = (value: unknown): AppTheme | undefined => {
	if (typeof value !== 'object' || value === null) return undefined;

	const { id, ansi, colors, name, syntax } = value as Record<string, unknown>;
	const base = readColors(colors, BASE_NAMES);
	const terminal = readColors(ansi, ANSI_NAMES);
	const code = readColors(syntax, SYNTAX_NAMES);
	const more = code && readMore(syntax, SYNTAX_MORE_NAMES);
	const baseMore = base && readMore(colors, COLOR_MORE_NAMES);

	if (!base || !baseMore || !terminal || !code || !more) return undefined;
	if (typeof id !== 'string' || !ID.test(id)) return undefined;
	if (typeof name !== 'string' || !name.trim()) return undefined;

	return {
		id,
		ansi: terminal,
		colors: { ...base, ...baseMore },
		name: name.trim().slice(0, NAME_MAX),
		syntax: { ...code, ...more },
		// said by its ground: a dark theme that claims to be light would not be read
		type: typeOf(base.background),
	};
};
