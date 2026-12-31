import { type ITheme } from '@xterm/xterm';
import { ANSI_FALLBACK, ANSI_NAMES } from '../themes/theme.model.ts';

/*
 * The colours of a terminal, taken from the theme of the app: its surface, its text
 * and its accent come from the tokens of the kit, so a terminal follows light, dark,
 * pure black, high contrast and the accent the person chose. The sixteen ANSI colours
 * are the ones of the colour theme in use, or data of the app without one: programs
 * choose among them by number.
 */

/** What a terminal wears where the tokens cannot be read (a spec has no canvas). */
const FALLBACK = {
	accent: '#4169e1',
	background: '#0f1117',
	foreground: '#e6e9f0',
};

/** The attributes of `<html>` that change the colours of the app. */
export const THEME_ATTRIBUTES = [
	'data-backdrop-content',
	'data-theme',
	'data-palette',
	'data-dark',
	'data-contrast',
	'data-accent',
] as const;

const hex = (value: number) => value.toString(16).padStart(2, '0');

/**
 * Resolves a CSS colour, whatever its notation, to `#rrggbb`: the terminal only takes
 * that one. A canvas paints it and the pixel is read back.
 *
 * @param color - a CSS colour (`var(--ui-color-foreground)`)
 * @param fallback - what to give where nothing can be painted
 *
 * @returns the colour as `#rrggbb`
 */
export const resolveColor = (color: string, fallback: string) => {
	const probe = document.createElement('span');

	probe.style.color = color;
	probe.hidden = true;
	document.body.append(probe);

	const computed = getComputedStyle(probe).color;

	probe.remove();

	const context = document
		.createElement('canvas')
		.getContext('2d', { willReadFrequently: true });

	if (!context || !computed) return fallback;

	context.fillStyle = computed;
	context.fillRect(0, 0, 1, 1);

	const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;

	return `#${hex(red)}${hex(green)}${hex(blue)}`;
};

/**
 * The sixteen colours of the theme in use (`--app-ansi-*`), or the app's own.
 *
 * @param isDark - whether the app is dark
 *
 * @returns the colours, by their names
 */
export const readAnsi = (isDark: boolean) => {
	const style = getComputedStyle(document.documentElement);
	const own = ANSI_FALLBACK[isDark ? 'dark' : 'light'];

	return Object.fromEntries(
		ANSI_NAMES.map((name, index) => [
			name,
			style.getPropertyValue(`--app-ansi-${index}`).trim() || own[name],
		]),
	);
};

/**
 * The colours of a terminal for the theme the app wears now.
 *
 * @returns the theme of the terminal
 */
export const readTerminalTheme = (): ITheme => {
	const isDark = document.documentElement.dataset.theme !== 'light';
	const background = resolveColor(
		'var(--ui-color-background)',
		FALLBACK.background,
	);
	const foreground = resolveColor(
		'var(--ui-color-foreground)',
		FALLBACK.foreground,
	);
	const accent = resolveColor('var(--ui-color-primary)', FALLBACK.accent);

	return {
		...readAnsi(isDark),
		// where the window is of a material and terminals let it through, the
		// terminal paints no ground: the one of its pane shows, see-through
		background:
			document.documentElement.dataset.backdropContent === undefined
				? background
				: '#00000000',
		cursor: accent,
		cursorAccent: background,
		foreground,
		// the accent, see-through: what is selected stays readable under it
		selectionBackground: `${accent}55`,
		selectionInactiveBackground: `${accent}2e`,
	};
};
