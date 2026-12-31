import {
	ANSI_NAMES,
	type AppTheme,
	type ColorMoreName,
	contrast,
	mix,
	SYNTAX_MORE_NAMES,
	SYNTAX_NAMES,
} from './theme.model.ts';

/*
 * From a theme to what the kit is painted with. A theme says a few colours; the rest
 * of the scale is worked out from them, and what is read is moved away from its
 * ground until it can be.
 */

/**
 * The order of the layers of the page (`#libs/ui-core/styles/index.css`): before the
 * first paint this sheet is the first one there is, and it would set another.
 */
const LAYERS = '@layer reset,ui.tokens,ui.base,ui.components,ui.print;';

/**
 * The colour of each kind of action in a menu, and of what waits to be applied, as the kit
 * has them. A theme keeps them, moved as little as it takes to be told from its own menus.
 */
export const TONES = {
	dark: {
		agent: '#f3a05f',
		create: '#4ed5c8',
		edit: '#f58bbd',
		git: '#b79cf7',
		open: '#86b1ff',
		run: '#5fd08f',
		settings: '#aab0bb',
		star: '#f2c037',
		terminal: '#5cc8ea',
	},
	light: {
		agent: '#b9560a',
		create: '#007e7a',
		edit: '#c2367f',
		git: '#7a56c8',
		open: '#2e62c9',
		run: '#1c8a52',
		settings: '#5f6168',
		star: '#9a6b00',
		terminal: '#0d7fa8',
	},
} as const;

const PENDING = { dark: '#f0a35e', light: '#a04604' } as const;

/** What text needs from its ground, and what an edge or an icon does (WCAG AA). */
const TEXT = 4.5;
const EDGE = 3;

/**
 * A colour that is told from every ground it is on: itself, or as little lighter (or
 * darker) as it takes.
 *
 * @param color - the colour
 * @param grounds - what it is drawn on
 * @param ratio - the contrast it needs
 *
 * @returns the colour
 */
export const readable = (
	color: string,
	grounds: readonly string[],
	ratio: number = TEXT,
) => {
	const isRead = (candidate: string) =>
		grounds.every((ground) => contrast(candidate, ground) >= ratio);

	if (isRead(color)) return color;

	const away =
		contrast('#ffffff', grounds[0]) > contrast('#000000', grounds[0])
			? '#ffffff'
			: '#000000';

	for (let amount = 0.04; amount < 1; amount += 0.04) {
		const candidate = mix(color, away, amount);

		if (isRead(candidate)) return candidate;
	}

	return away;
};

/** The ink that is read on a fill: near white, or near black. */
const inkOn = (fill: string) =>
	contrast('#ffffff', fill) >= TEXT ||
	contrast('#ffffff', fill) >= contrast('#0b0b0c', fill)
		? '#ffffff'
		: '#0b0b0c';

/** The fill a white text is read on: itself, or as little darker as it takes. */
const fillOf = (color: string) => {
	let fill = color;

	for (
		let amount = 0.04;
		amount < 1 && contrast('#ffffff', fill) < TEXT;
		amount += 0.04
	)
		fill = mix(color, '#000000', amount);

	return fill;
};

/** The views a theme may give an accent of their own, and the colour that says it. */
const PLACES = {
	agents: 'placeAgents',
	data: 'placeData',
	files: 'placeFiles',
	git: 'placeGit',
	http: 'placeHttp',
} as const satisfies Record<string, ColorMoreName>;

/** The tokens of a theme: what is always its own, and what an accent takes over. */
export interface ThemeTokens {
	/** Of the colour of the app: not used when the person chose an accent. */
	accent: Record<string, string>;
	base: Record<string, string>;
	/** The accent of each view that has one, by the name of the view. */
	places: Record<string, Record<string, string>>;
}

/**
 * The tokens of the kit, and the colours of terminals and of code, for a theme.
 *
 * @param theme - the theme
 *
 * @returns the tokens, by the name of their variable
 */
export const themeTokens = ({
	ansi,
	colors,
	syntax,
	type,
}: AppTheme): ThemeTokens => {
	const { background, border, foreground, page } = colors;
	const isDark = type === 'dark';
	const step = (amount: number) => mix(background, foreground, amount);
	const popover = isDark ? step(0.1) : background;
	const card = colors.surface;
	// a window of cards: the card is lighter than its ground whatever the theme says
	const [darkest] = [background, card, ...(isDark ? [] : [page])].toSorted(
		(one, other) => contrast(one, '#000000') - contrast(other, '#000000'),
	);
	const sheet =
		contrast(darkest, popover) >= 1.03
			? darkest
			: mix(background, foreground, 0.04);
	const muted = step(0.07);
	const secondary = step(isDark ? 0.14 : 0.1);
	const grounds = [
		background,
		page,
		card,
		popover,
		sheet,
		muted,
		secondary,
	];
	const ink = readable(foreground, grounds);
	const soft = readable(mix(ink, background, 0.2), grounds);
	const faint = readable(mix(ink, background, 0.35), grounds);
	const line = contrast(border, background) >= 1.15 ? border : step(0.18);
	const input = readable(step(0.45), grounds, EDGE);
	const status = (name: string, color: string) => {
		const subtle = mix(background, color, isDark ? 0.16 : 0.14);

		return {
			[`--ui-color-${name}-base`]: mix(background, color, 0.55),
			[`--ui-color-${name}-strong`]: readable(color, grounds, EDGE),
			[`--ui-color-${name}-subtle`]: subtle,
			[`--ui-color-${name}-text`]: readable(mix(color, ink, 0.15), [
				...grounds,
				subtle,
			]),
		};
	};
	const accentTokens = (color: string, filled?: string) => {
		const accent = readable(color, [background, page, card], EDGE);
		const fill = filled ?? accent;

		return {
			'--ui-color-accent': accent,
			'--ui-color-accent-foreground': inkOn(accent),
			'--ui-color-control-checked': accent,
			'--ui-color-control-checked-foreground': inkOn(accent),
			'--ui-color-link': readable(accent, grounds),
			'--ui-color-primary': fill,
			'--ui-color-primary-fill': fill,
			'--ui-color-primary-foreground': inkOn(fill),
			'--ui-color-ring': accent,
		};
	};
	// a row that waits has a breath of its colour behind its text
	const waiting = mix(popover, '#c2560a', 0.09);
	const code = (color: string) => readable(color, [background, muted]);

	return {
		accent: accentTokens(colors.accent, colors.fill),
		base: {
			'--ui-color-background': background,
			'--ui-color-border': line,
			'--ui-color-card': card,
			'--ui-color-danger-line': readable(colors.danger, grounds, EDGE),
			'--ui-color-destructive': readable(colors.danger, grounds, EDGE),
			'--ui-color-disabled': step(0.24),
			'--ui-color-disabled-subtle': muted,
			'--ui-color-foreground': ink,
			'--ui-color-foreground-faint': faint,
			'--ui-color-foreground-soft': soft,
			'--ui-color-input': input,
			'--ui-color-input-hover': readable(step(0.6), grounds, EDGE),
			'--ui-color-line': line,
			'--ui-color-line-soft': mix(background, line, 0.65),
			'--ui-color-muted': muted,
			'--ui-color-neutral-50': muted,
			'--ui-color-neutral-100': step(0.16),
			'--ui-color-neutral-200': step(0.24),
			'--ui-color-neutral-300': input,
			'--ui-color-neutral-400': soft,
			'--ui-color-neutral-500': mix(ink, background, 0.08),
			'--ui-color-page': page,
			'--ui-color-pending-text': readable(PENDING[type], [
				...grounds,
				sheet,
				waiting,
			]),
			'--ui-color-placeholder': faint,
			'--ui-color-popover': popover,
			'--ui-color-secondary': secondary,
			'--ui-color-sheet': sheet,
			'--ui-color-sheet-card': popover,
			'--ui-color-surface-2': step(0.04),
			'--ui-color-thumb': isDark ? step(0.32) : card,
			...Object.fromEntries(
				Object.entries(TONES[type]).map(([name, color]) => [
					`--ui-tone-${name}`,
					readable(color, [popover, muted, secondary], EDGE),
				]),
			),
			...status('danger', colors.danger),
			...status('info', colors.info),
			...status('success', colors.success),
			...status('warning', colors.warning),
			...Object.fromEntries(
				ANSI_NAMES.map((name, index) => [
					`--app-ansi-${index}`,
					ansi[name],
				]),
			),
			...Object.fromEntries(
				// a part the theme does not say has no variable: the sheet of the
				// code gives it the colour of another (syntax.module.css)
				[...SYNTAX_NAMES, ...SYNTAX_MORE_NAMES].flatMap((name) => {
					const color = syntax[name];

					return color
						? [[`--app-syntax-${name}`, code(color)] as const]
						: [];
				}),
			),
		},
		places: Object.fromEntries(
			Object.entries(PLACES).flatMap(([view, name]) => {
				const color = colors[name];

				return color
					? [
							[
								view,
								{
									...accentTokens(color, fillOf(color)),
									'--app-place': readable(color, grounds),
								},
							] as const,
						]
					: [];
			}),
		),
	};
};

const rule = (selector: string, tokens: Record<string, string>) =>
	`${selector}{${Object.entries(tokens)
		.map(([name, value]) => `${name}:${value}`)
		.join(';')}}`;

/**
 * The style sheet of the themes in use: the one for when the app is light and the one
 * for when it is dark. With more contrast asked for, neither applies.
 *
 * @param themes - the themes; the ones of the kit are left out
 *
 * @returns the style sheet; empty for none
 */
export const themeSheet = (themes: readonly AppTheme[]) => {
	if (themes.length === 0) return '';

	const rules = themes.flatMap((theme) => {
		const { accent, base, places } = themeTokens(theme);
		const root = `:root[data-palette][data-theme='${theme.type}']:not([data-contrast])`;

		const own = `${root}:not([data-accent])`;

		return [
			rule(root, base),
			rule(own, accent),
			// the view on show, its button, and the app while it is the last one used
			...Object.entries(places).map(([view, tokens]) =>
				rule(
					`${own}[data-place='${view}'],${own} [data-place='${view}']`,
					tokens,
				),
			),
		];
	});

	return `${LAYERS}@layer ui.tokens{${rules.join('')}}`;
};
