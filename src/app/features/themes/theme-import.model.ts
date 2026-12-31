import {
	ANSI_FALLBACK,
	ANSI_NAMES,
	type AnsiName,
	type AppTheme,
	chroma,
	contrast,
	mix,
	readTheme,
	solid,
	SYNTAX_FALLBACK,
	SYNTAX_MORE_NAMES,
	SYNTAX_NAMES,
	type SyntaxMoreName,
	type SyntaxName,
	typeOf,
} from './theme.model.ts';

/*
 * Themes of other apps, brought to the one of this app: the colour themes of VS Code
 * and the colour schemes of Windows Terminal. What they do not say is worked out from
 * what they do.
 */

/** The largest file that is looked at. */
export const IMPORT_MAX = 512 * 1024;

/**
 * Reads JSON as editors write their settings: with comments, and commas at the end of
 * lists.
 *
 * @param source - the text
 *
 * @returns what it holds; it throws when it is not JSON even so
 */
export const parseJsonc = (source: string): unknown =>
	JSON.parse(
		source
			.replace(/^\ufeff/u, '')
			// a string is kept as it is: what looks like a comment in it is not one
			.replaceAll(
				/(?<text>"(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//gu,
				'$<text>',
			)
			.replaceAll(
				/(?<text>"(?:\\.|[^"\\])*")|,(?=\s*[\]}])/gu,
				'$<text>',
			),
	);

type Loose = Readonly<Record<string, unknown>>;

const isObject = (value: unknown): value is Loose =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/** The scopes of TextMate each part of code is looked for in, the best one first. */
const SCOPES: Record<SyntaxName, readonly string[]> = {
	comment: ['comment.line', 'comment'],
	function: [
		'entity.name.function',
		'support.function',
		'meta.function-call',
	],
	invalid: ['invalid.illegal', 'invalid'],
	keyword: ['keyword.control', 'keyword', 'storage.type', 'storage'],
	meta: [
		'punctuation.separator',
		'punctuation',
		'keyword.operator',
		'meta.preprocessor',
	],
	name: ['variable.other.readwrite', 'variable.other', 'variable'],
	number: ['constant.numeric', 'constant'],
	string: ['string.quoted.double', 'string'],
	type: [
		'entity.name.type.class',
		'entity.name.type',
		'support.class',
		'support.type',
		'entity.name.class',
	],
};

/**
 * The scopes the parts a theme may say are looked for in. A theme that names none of
 * one leaves it out, and the part takes the colour of another.
 */
const MORE_SCOPES: Record<SyntaxMoreName, readonly string[]> = {
	attribute: ['entity.other.attribute-name'],
	constant: ['constant.language.boolean', 'constant.language'],
	decorator: [
		'entity.name.function.decorator',
		'meta.decorator',
		'storage.type.annotation',
		'punctuation.decorator',
	],
	definition: ['entity.name.function'],
	// the ones of arithmetic first: `new` and `typeof` are often said as keywords
	operator: ['keyword.operator.arithmetic', 'keyword.operator'],
	property: [
		'variable.other.property',
		'variable.other.object.property',
		'meta.object-literal.key',
		'support.type.property-name',
	],
	punctuation: ['punctuation.separator', 'punctuation', 'meta.brace'],
	regexp: ['string.regexp'],
	tag: ['entity.name.tag'],
	variable: ['support.variable', 'variable.language'],
};

/**
 * The colour a list of rules gives to a scope: of the rule that says most of it and,
 * among equals, of the last one.
 */
const scopeColor = (rules: readonly unknown[], scope: string) => {
	let best: undefined | { color: unknown; length: number };

	for (const rule of rules) {
		if (!isObject(rule) || !isObject(rule.settings)) continue;

		const { foreground } = rule.settings;
		const selectors =
			typeof rule.scope === 'string'
				? rule.scope.split(',')
				: Array.isArray(rule.scope)
					? rule.scope
					: [];

		for (const selector of selectors) {
			if (typeof selector !== 'string' || !foreground) continue;

			const name = selector.trim();

			if (scope !== name && !scope.startsWith(`${name}.`)) continue;
			if (!best || name.length >= best.length)
				best = { color: foreground, length: name.length };
		}
	}

	return best?.color;
};

const capital = (name: string) => name[0].toUpperCase() + name.slice(1);

/** Where VS Code may say the colour an app is known by, the best one first. */
const ACCENTS = [
	'button.background',
	'activityBarBadge.background',
	'focusBorder',
	'badge.background',
	'progressBar.background',
	'textLink.foreground',
	'editorCursor.foreground',
	'terminal.ansiBlue',
];

const fromVscode = (
	theme: Loose,
	id: string,
	name: string,
): AppTheme | undefined => {
	const colors = isObject(theme.colors) ? theme.colors : {};
	const background = solid(colors['editor.background'], '#ffffff');

	if (!background) return undefined;

	const type = typeOf(background);
	const pick = (...keys: string[]) => {
		for (const key of keys) {
			const color = solid(colors[key], background);

			if (color) return color;
		}

		return undefined;
	};
	const foreground =
		pick('editor.foreground', 'foreground') ??
		(type === 'dark' ? '#d4d4d4' : '#333333');
	const ansi = Object.fromEntries(
		ANSI_NAMES.map((color) => [
			color,
			pick(`terminal.ansi${capital(color)}`) ??
				// a scheme with no bright ones uses the others for them
				(color.startsWith('bright')
					? pick(`terminal.ansi${color.slice('bright'.length)}`)
					: undefined) ??
				ANSI_FALLBACK[type][color],
		]),
	) as AppTheme['ansi'];
	const rules = [theme.tokenColors, theme.settings].find((list) =>
		Array.isArray(list),
	) as undefined | unknown[];
	const said = (scopes: readonly string[]) =>
		scopes
			.map((scope) => scopeColor(rules ?? [], scope))
			.map((color) => solid(color, background));
	const base = Object.fromEntries(
		SYNTAX_NAMES.map((part) => {
			const found = said(SCOPES[part]).find(
				(color) =>
					color &&
					// what is wrong is often said by its ground, with a white
					// text over it: that is no colour for it here
					(part !== 'invalid' || chroma(color) > 0.3),
			);

			return [
				part,
				found ??
					(part === 'comment'
						? mix(foreground, background, 0.45)
						: part === 'invalid'
							? ansi.red
							: foreground),
			];
		}),
	) as Record<SyntaxName, string>;
	const more = Object.fromEntries(
		SYNTAX_MORE_NAMES.flatMap((part) => {
			const found =
				said(MORE_SCOPES[part]).find(Boolean) ??
				// a theme that says nothing of its marks leaves them as its text:
				// the colour of its operators is not theirs
				(part === 'punctuation' ? foreground : undefined);

			// what another part says already is not said twice
			return found && found !== base[SYNTAX_FALLBACK[part]]
				? [[part, found]]
				: [];
		}),
	) as Partial<Record<SyntaxMoreName, string>>;
	const syntax: AppTheme['syntax'] = { ...base, ...more };
	const page =
		pick('sideBar.background', 'titleBar.activeBackground') ?? background;
	// a line is quiet: some themes draw a bright one around what is chosen
	const border = ['panel.border', 'sideBar.border', 'editorGroup.border']
		.map((key) => pick(key))
		.find((color) => color && contrast(color, background) < 2.2);
	const accent =
		ACCENTS.map((key) => pick(key)).find(
			(color) =>
				color && chroma(color) > 0.2 && contrast(color, background) > 2,
		) ?? ansi.blue;

	return {
		id,
		ansi,
		name,
		syntax,
		type,
		colors: {
			accent,
			background,
			danger: ansi.red,
			foreground,
			info: ansi.cyan,
			page,
			success: ansi.green,
			warning: ansi.yellow,
			border: border ?? mix(background, foreground, 0.16),
			surface:
				pick('editorWidget.background', 'dropdown.background') ??
				mix(background, foreground, 0.06),
		},
	};
};

/**
 * The file a theme of VS Code builds on. It is not at hand when only the theme is
 * brought: the colours it says are missing.
 *
 * @param source - the text of the theme
 *
 * @returns the name of that file; nothing when the theme says all of its colours
 */
export const includedBy = (source: string): string | undefined => {
	try {
		const value = parseJsonc(source);
		const include = isObject(value) ? value.include : undefined;

		return typeof include === 'string' && include !== ''
			? include.split(/[/\\]/u).at(-1)
			: undefined;
	} catch {
		return undefined;
	}
};

/** Windows Terminal calls magenta purple. */
const schemeKey = (color: AnsiName) =>
	color.replace(/magenta$/iu, (name) =>
		name === 'magenta' ? 'purple' : 'Purple',
	);

const fromScheme = (
	scheme: Loose,
	id: string,
	name: string,
): AppTheme | undefined => {
	const background = solid(scheme.background, '#000000');
	const foreground = solid(scheme.foreground, '#000000');

	if (!background || !foreground) return undefined;

	const type = typeOf(background);
	const ansi = Object.fromEntries(
		ANSI_NAMES.map((color) => [
			color,
			solid(scheme[schemeKey(color)], background) ??
				ANSI_FALLBACK[type][color],
		]),
	) as AppTheme['ansi'];

	return {
		id,
		ansi,
		name,
		type,
		colors: {
			accent: ansi.blue,
			background,
			border: mix(background, foreground, 0.16),
			danger: ansi.red,
			foreground,
			info: ansi.cyan,
			page: mix(background, foreground, type === 'dark' ? 0.02 : 0.04),
			success: ansi.green,
			surface: mix(background, foreground, 0.06),
			warning: ansi.yellow,
		},
		// a scheme says nothing of code: its colours stand for the parts they
		// usually have
		syntax: {
			comment: mix(foreground, background, 0.45),
			function: ansi.blue,
			invalid: ansi.red,
			keyword: ansi.magenta,
			meta: mix(foreground, background, 0.25),
			name: foreground,
			number: ansi.yellow,
			string: ansi.green,
			type: ansi.cyan,
		},
	};
};

/**
 * Takes a theme from a file: one of this app, a colour theme of VS Code or a colour
 * scheme of Windows Terminal (alone, or the first of its settings).
 *
 * @param source - the text of the file
 * @param fileName - its name, which a theme with none takes
 * @param idOf - gives an id to a name
 *
 * @returns the theme; nothing when the file is not one
 */
export const importTheme = (
	source: string,
	fileName: string,
	idOf: (name: string) => string,
): AppTheme | undefined => {
	if (source.length > IMPORT_MAX) return undefined;

	let value: unknown;

	try {
		value = parseJsonc(source);
	} catch {
		return undefined;
	}

	const schemes = isObject(value) ? value.schemes : undefined;

	if (Array.isArray(schemes)) [value] = schemes;
	if (!isObject(value)) return undefined;

	const name =
		(typeof value.name === 'string' && value.name.trim()) ||
		fileName.replace(/(?:[-._]color-theme)?\.jsonc?$/iu, '') ||
		'Theme';
	const id = idOf(name);
	const own = readTheme({ ...value, id, name });

	if (own) return own;

	// read again: whatever a file says, what comes out of it are colours
	return readTheme(
		isObject(value.colors)
			? fromVscode(value, id, name)
			: fromScheme(value, id, name),
	);
};
