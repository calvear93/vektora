import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { BUILTIN_THEMES } from './builtin.ts';
import { VEKTORA_DARK, VEKTORA_LIGHT, VEKTORA_OLED } from './own-looks.ts';
import {
	contrast,
	idFrom,
	isColor,
	mix,
	readTheme,
	solid,
	SYNTAX_FALLBACK,
	SYNTAX_MORE_NAMES,
	syntaxColor,
} from './theme.model.ts';
import { importTheme, includedBy, parseJsonc } from './theme-import.model.ts';
import { themeSheet, themeTokens, TONES } from './theme-tokens.model.ts';

const ALL = [...BUILTIN_THEMES, VEKTORA_DARK, VEKTORA_LIGHT, VEKTORA_OLED];
const byName = (name: string) => name;

describe('the themes the app brings', () => {
	test('every file is a theme, with an id of its own', () => {
		const files = import.meta.glob('./builtin/*.json');

		expect(BUILTIN_THEMES).toHaveLength(Object.keys(files).length);
		expect(new Set(BUILTIN_THEMES.map(({ id }) => id)).size).toBe(
			BUILTIN_THEMES.length,
		);
		expect(
			BUILTIN_THEMES.filter(({ type }) => type === 'light').length,
		).toBeGreaterThan(7);
	});

	test.each(ALL.map((theme) => [theme.id, theme] as const))(
		'%s can be read: its texts on every surface, and its code',
		(_, theme) => {
			const { accent, base } = themeTokens(theme);
			const of = (name: string) => base[`--ui-color-${name}`];
			const grounds = [
				'background',
				'page',
				'card',
				'popover',
				'sheet',
				'muted',
				'secondary',
			].map(of);
			const texts = [
				of('foreground'),
				of('foreground-soft'),
				of('foreground-faint'),
				accent['--ui-color-link'],
				...['danger', 'info', 'success', 'warning'].map((name) =>
					of(`${name}-text`),
				),
			];

			for (const ground of grounds)
				for (const text of texts)
					expect(contrast(text, ground)).toBeGreaterThanOrEqual(4.5);

			for (const [name, color] of Object.entries(base))
				if (name.startsWith('--app-syntax'))
					expect(
						contrast(color, of('background')),
					).toBeGreaterThanOrEqual(4.5);

			expect(
				contrast(
					accent['--ui-color-primary'],
					accent['--ui-color-primary-foreground'],
				),
			).toBeGreaterThanOrEqual(4.5);
			expect(
				Object.values({ ...accent, ...base }).filter(
					(color) => !isColor(color),
				),
			).toStrictEqual([]);
		},
	);
});

describe('the window of the settings and the menus', () => {
	const luminance = (color: string) => contrast(color, '#000000');

	test.each(ALL.map((theme) => [theme.id, theme] as const))(
		'%s: its cards are lighter than their ground, and its icons are told',
		(_, theme) => {
			const { base } = themeTokens(theme);
			const sheet = base['--ui-color-sheet'];
			const card = base['--ui-color-sheet-card'];

			expect(luminance(card)).toBeGreaterThan(luminance(sheet));
			expect(contrast(card, sheet)).toBeGreaterThanOrEqual(1.03);
			expect(
				contrast(base['--ui-color-pending-text'], card),
			).toBeGreaterThanOrEqual(4.5);

			for (const name of Object.keys(TONES.dark))
				for (const ground of ['popover', 'muted', 'secondary'])
					expect(
						contrast(
							base[`--ui-tone-${name}`],
							base[`--ui-color-${ground}`],
						),
					).toBeGreaterThanOrEqual(3);
		},
	);

	test.each([
		['light', 'tokens/color.css'],
		['dark', 'themes/dark.css'],
	] as const)('the %s ones are those of the kit', (type, file) => {
		const css = readFileSync(
			join('src/libs/ui-core/styles', file),
			'utf8',
		);

		for (const [name, color] of Object.entries(TONES[type]))
			expect(css).toContain(`--ui-tone-${name}: ${color};`);
	});
});

describe('a theme with an accent for each view', () => {
	const prisma = BUILTIN_THEMES.filter(({ id }) => id.startsWith('prisma-'));

	test.each(prisma.map((theme) => [theme.id, theme] as const))(
		'%s: each view has its own, and it can be read',
		(_, theme) => {
			const { base, places } = themeTokens(theme);

			expect(Object.keys(places).toSorted()).toStrictEqual([
				'agents',
				'data',
				'files',
				'git',
				'http',
			]);
			expect(
				new Set(
					Object.values(places).map((place) => place['--app-place']),
				).size,
			).toBe(5);

			for (const place of Object.values(places)) {
				expect(
					contrast(
						place['--ui-color-primary']!,
						place['--ui-color-primary-foreground']!,
					),
				).toBeGreaterThanOrEqual(4.5);
				expect(
					contrast(
						place['--app-place']!,
						base['--ui-color-page']!,
					),
				).toBeGreaterThanOrEqual(4.5);
			}
			expect(themeSheet([theme])).toContain("[data-place='git']");
		},
	);

	test('the rest have one for all, and what is not a colour is refused', () => {
		expect(themeTokens(VEKTORA_DARK).places).toStrictEqual({});
		expect(themeSheet([VEKTORA_DARK])).not.toContain('data-place');
		expect(readTheme(prisma[0])).toStrictEqual(prisma[0]);
		expect(
			readTheme({
				...prisma[0],
				colors: { ...prisma[0]!.colors, placeGit: 'url(x)' },
			}),
		).toBeUndefined();
	});
});

describe('what goes ahead with more than the usual', () => {
	test('it is the same orange in every theme, and its text is read on it', () => {
		const colorTokens = readFileSync(
			'src/libs/ui-core/styles/tokens/color.css',
			'utf8',
		);
		const [fill, ink] = ['fill', 'foreground'].map(
			(name) =>
				new RegExp(
					String.raw`--ui-color-caution-${name}: (#[\da-f]{6});`,
					'u',
				).exec(colorTokens)![1]!,
		) as [string, string];

		expect(contrast(fill, ink)).toBeGreaterThanOrEqual(4.5);

		// and the button is told apart from the page it is on
		for (const { colors } of ALL)
			expect(contrast(fill, colors.background)).toBeGreaterThan(2);
	});
});

describe('the parts of code a theme may say', () => {
	test('the themes the app brings say some, and none that is said already', () => {
		for (const { id, syntax } of BUILTIN_THEMES) {
			const said = SYNTAX_MORE_NAMES.filter((name) => syntax[name]);

			expect(said.length, id).toBeGreaterThan(2);
			expect(
				said.filter(
					(name) => syntax[name] === syntax[SYNTAX_FALLBACK[name]],
				),
				id,
			).toStrictEqual([]);
		}
	});

	test('a theme that says none is read as it was, and each takes another', () => {
		const { syntax } = readTheme(VEKTORA_DARK)!;
		const { base } = themeTokens(VEKTORA_DARK);

		expect(syntax).toStrictEqual(VEKTORA_DARK.syntax);
		expect(syntaxColor(syntax, 'tag')).toBe(syntax.keyword);
		expect(syntaxColor(syntax, 'property')).toBe(syntax.name);
		expect(syntaxColor(syntax, 'regexp')).toBe(syntax.string);
		// with no variable of its own, the sheet of the code gives it the other
		expect(
			Object.keys(base).filter((name) => name.startsWith('--app-syntax')),
		).toHaveLength(9);
	});

	test('one it says is kept, painted and can be read', () => {
		const theme = readTheme({
			...VEKTORA_DARK,
			syntax: { ...VEKTORA_DARK.syntax, more: 7, tag: '#FF8800' },
		})!;
		const { base } = themeTokens(theme);

		expect(theme.syntax).toStrictEqual({
			...VEKTORA_DARK.syntax,
			tag: '#ff8800',
		});
		expect(syntaxColor(theme.syntax, 'tag')).toBe('#ff8800');
		expect(base['--app-syntax-tag']).toBe('#ff8800');
		expect(base['--app-syntax-attribute']).toBeUndefined();
		expect(themeSheet([theme])).toContain('--app-syntax-tag:#ff8800');
		expect(themeSheet([VEKTORA_DARK])).not.toContain('--app-syntax-tag');
	});

	test.each(['red', '#fff', 'url(https://x)', '#112233;}html{x:y', 7])(
		'a theme is refused when one of them is %s',
		(tag) => {
			expect(
				readTheme({
					...VEKTORA_DARK,
					syntax: { ...VEKTORA_DARK.syntax, tag },
				}),
			).toBeUndefined();
		},
	);
});

describe('colours', () => {
	test('one with an alpha is what is seen over its ground', () => {
		expect(solid('#fff', '#000000')).toBe('#ffffff');
		expect(solid('#FFFFFF80', '#000000')).toBe('#808080');
		expect(solid('red', '#000000')).toBeUndefined();
		expect(solid('#12345', '#000000')).toBeUndefined();
		expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
	});

	test('an id is the name of a file, and nobody has it', () => {
		expect(idFrom('  Año Nuevo! ', [])).toBe('ano-nuevo');
		expect(idFrom('Nord', ['nord', 'nord-2'])).toBe('nord-3');
		expect(idFrom('../../x', [])).toBe('x');
		expect(idFrom('***', [])).toBe('theme');
	});
});

describe('a theme of the app', () => {
	test('is given back as it was written', () => {
		expect(
			importTheme(JSON.stringify(VEKTORA_DARK), 'x.json', () => 'mine'),
		).toStrictEqual({ ...VEKTORA_DARK, id: 'mine' });
	});

	test.each([
		'red',
		'#fff',
		'#11223',
		'url(https://x)',
		'#112233;}html{display:none',
		7,
		null,
	])('is refused when a colour of it is %s', (page) => {
		expect(
			readTheme({
				...VEKTORA_DARK,
				colors: { ...VEKTORA_DARK.colors, page },
			}),
		).toBeUndefined();
	});

	test('is refused when it is named as a path', () => {
		for (const id of ['../x', 'a/b', String.raw`a\b`, '.x', 'x.', ''])
			expect(readTheme({ ...VEKTORA_DARK, id })).toBeUndefined();
	});
});

describe('a theme of VS Code', () => {
	const source = `// a comment
	{
		"name": "Mine", /* another */
		"colors": {
			"editor.background": "#101010",
			"editor.foreground": "#eeeeee",
			"sideBar.background": "#080808",
			"button.background": "#ff8800",
			"terminal.ansiRed": "#cc0000",
			"evil": "url(//x)",
		},
		"tokenColors": [
			{ "settings": { "foreground": "#010101" } },
			{ "scope": "comment, string", "settings": { "foreground": "#777777" } },
			{ "scope": ["string.quoted"], "settings": { "foreground": "#00ff00" } },
			{ "scope": "keyword", "settings": { "foreground": "javascript:1" } },
		],
	}`;

	test('gives its surfaces, its accent, its terminal and its code', () => {
		const theme = importTheme(source, 'x.json', byName);

		expect(theme).toMatchObject({
			name: 'Mine',
			type: 'dark',
			ansi: { brightRed: '#cc0000', red: '#cc0000' },
			colors: {
				accent: '#ff8800',
				background: '#101010',
				danger: '#cc0000',
				page: '#080808',
			},
			syntax: {
				comment: '#777777',
				keyword: '#eeeeee',
				string: '#00ff00',
			},
		});
		expect(JSON.stringify(theme)).not.toMatch(/javascript|url/u);
	});

	test('gives the parts of code it tells apart, and only those', () => {
		const theme = importTheme(
			JSON.stringify({
				colors: {
					'editor.background': '#101010',
					'editor.foreground': '#eeeeee',
				},
				tokenColors: [
					{ scope: 'keyword', settings: { foreground: '#aa00aa' } },
					{
						scope: ['keyword.operator.arithmetic'],
						settings: { foreground: '#00aaaa' },
					},
					{ scope: 'string', settings: { foreground: '#00aa00' } },
					{
						scope: 'entity.name.tag, variable.language',
						settings: { foreground: '#aa0000' },
					},
					{
						scope: 'entity.other.attribute-name',
						settings: { foreground: '#aaaa00' },
					},
					{
						scope: 'variable.other.property',
						settings: { foreground: '#0000aa' },
					},
					{
						scope: 'constant.language',
						settings: { foreground: '#aa5500' },
					},
					{
						scope: 'entity.name.function',
						settings: { foreground: '#5500aa' },
					},
				],
			}),
			'x.json',
			byName,
		);

		expect(theme?.syntax).toStrictEqual({
			attribute: '#aaaa00',
			comment: expect.any(String) as string,
			constant: '#aa5500',
			// a decorator is a function to most themes; a function where it is
			// defined and a regular expression are what they take already
			decorator: '#5500aa',
			function: '#5500aa',
			invalid: expect.any(String) as string,
			keyword: '#aa00aa',
			// the one of `new` and `typeof`: the first the old parts look for
			meta: '#aa00aa',
			name: '#eeeeee',
			number: '#eeeeee',
			operator: '#00aaaa',
			property: '#0000aa',
			// a theme that says nothing of its marks leaves them as its text
			punctuation: '#eeeeee',
			string: '#00aa00',
			tag: '#aa0000',
			type: '#eeeeee',
			variable: '#aa0000',
		});
	});

	test('takes the name of its file when it has none', () => {
		expect(
			importTheme(
				'{"colors":{"editor.background":"#ffffff"}}',
				'my-color-theme.json',
				() => 'id',
			),
		).toMatchObject({ name: 'my', type: 'light' });
	});
});

test('a scheme of Windows Terminal is a theme, alone or in its settings', () => {
	const scheme = {
		background: '#0C0C0C',
		brightPurple: '#B4009E',
		foreground: '#CCCCCC',
		name: 'Campbell',
		purple: '#881798',
	};
	const theme = importTheme(JSON.stringify(scheme), 'x', () => 'campbell');

	expect(theme).toMatchObject({
		ansi: { brightMagenta: '#b4009e', magenta: '#881798' },
		colors: { background: '#0c0c0c' },
		name: 'Campbell',
	});
	expect(
		importTheme(
			JSON.stringify({ schemes: [scheme] }),
			'settings.json',
			() => 'campbell',
		),
	).toStrictEqual(theme);
});

test.each(['', 'no', '[]', '{}', '{"schemes":[]}', '{"colors":{}}', 'null'])(
	'%s is not a theme',
	(source) => {
		expect(importTheme(source, 'x.json', () => 'x')).toBeUndefined();
	},
);

test('what looks like a comment inside a text is kept', () => {
	expect(parseJsonc('{"a":"//x /*y*/ ,]",}')).toStrictEqual({
		a: '//x /*y*/ ,]',
	});
});

test('the sheet says the order of the layers before anything else', () => {
	const sheet = themeSheet([VEKTORA_DARK]);

	expect(themeSheet([])).toBe('');
	expect(sheet.startsWith('@layer reset,ui.tokens,')).toBe(true);
	expect(sheet).toContain("[data-theme='dark']:not([data-contrast])");
	expect(sheet).toContain('--app-ansi-15:#ffffff');
});

test('a theme that builds on another file says which one', () => {
	expect(includedBy('{"include": "./dark_plus.json", // its base\n}')).toBe(
		'dark_plus.json',
	);
	expect(includedBy('{"name": "All of it"}')).toBeUndefined();
	expect(includedBy('no theme')).toBeUndefined();
});

test('the themes of VS Code its own people use come with the app', () => {
	expect(BUILTIN_THEMES.map(({ id }) => id)).toEqual(
		expect.arrayContaining([
			'dark-2026',
			'light-2026',
			'one-hunter-vercel',
			'vercel-2024-dark',
			'vercel-2024-light',
		]),
	);
});
