import { ANSI_FALLBACK, type AppTheme } from './theme.model.ts';

/*
 * The app's own colours as themes: to draw them in small and to start a theme from.
 * What paints the app with them are the tokens of the kit, not these.
 */

/** The app while it is light. */
export const VEKTORA_LIGHT: AppTheme = {
	id: 'vektora-light',
	ansi: ANSI_FALLBACK.light,
	name: 'Vektora',
	type: 'light',
	colors: {
		accent: '#2e62c9',
		background: '#fdfdff',
		border: '#d5d9e1',
		danger: '#d93848',
		foreground: '#1e2229',
		info: '#0d7fa8',
		page: '#eef1f6',
		success: '#1c8a52',
		surface: '#f8f9fc',
		warning: '#e3a008',
	},
	syntax: {
		invalid: '#af2934',
		comment: '#60636a',
		function: '#155aa7',
		keyword: '#5e47a1',
		meta: '#4b5058',
		name: '#1e2229',
		number: '#854a00',
		string: '#016d3c',
		type: '#016869',
	},
};

/** The app while it is dark. */
export const VEKTORA_DARK: AppTheme = {
	id: 'vektora-dark',
	ansi: ANSI_FALLBACK.dark,
	name: 'Vektora',
	type: 'dark',
	colors: {
		accent: '#86b1ff',
		background: '#12151a',
		border: '#2d3037',
		danger: '#fa9296',
		fill: '#2e62c9',
		foreground: '#edeef1',
		info: '#81d5f0',
		page: '#0c0e13',
		success: '#84dfa5',
		surface: '#171a1f',
		warning: '#efcd79',
	},
	syntax: {
		invalid: '#fa9296',
		comment: '#9ca0a7',
		function: '#91c1fe',
		keyword: '#bfb1fe',
		meta: '#bbbec4',
		name: '#edeef1',
		number: '#f3ad6d',
		string: '#7ed49d',
		type: '#4ed5d5',
	},
};

/** The dark on a pure black. */
export const VEKTORA_OLED: AppTheme = {
	...VEKTORA_DARK,
	id: 'vektora-oled',
	name: 'OLED',
	colors: {
		...VEKTORA_DARK.colors,
		background: '#000000',
		border: '#262628',
		page: '#000000',
		surface: '#0a0a0b',
	},
};
