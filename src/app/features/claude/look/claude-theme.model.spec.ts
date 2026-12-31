import { describe, expect, test } from 'vitest';
import { contrast } from '../../themes/theme.model.ts';
import { type AppColors, claudeTheme } from './claude-theme.model.ts';

const LIGHT: AppColors = {
	accent: '#4169e1',
	background: '#ffffff',
	danger: '#c62828',
	foreground: '#1f2430',
	isDark: false,
	muted: '#6b7280',
	success: '#1b7f3b',
	warning: '#9a6700',
};
const DARK: AppColors = {
	accent: '#7c9cff',
	background: '#0f1117',
	danger: '#ff6b6b',
	foreground: '#e6e9f0',
	isDark: true,
	muted: '#8b93a7',
	success: '#4ade80',
	warning: '#fbbf24',
};
// a theme that is hard on it: a pale accent on a light ground, pale text
const PALE: AppColors = {
	...LIGHT,
	accent: '#ffe08a',
	foreground: '#9aa0ad',
	muted: '#c9ccd3',
	warning: '#ffe08a',
};

describe(claudeTheme, () => {
	test('starts from the theme of Claude that is as the app is', () => {
		expect(claudeTheme(LIGHT).base).toBe('light');
		expect(claudeTheme(DARK).base).toBe('dark');
	});

	test('marks what the person wrote with a wash of the accent, never dark on light', () => {
		for (const colors of [LIGHT, DARK]) {
			const { overrides } = claudeTheme(colors);
			const said = overrides.userMessageBackground;

			// near the ground of the terminal, and told from it
			expect(said).not.toBe(colors.background);
			expect(contrast(said, colors.background)).toBeLessThan(1.6);
			// under the pointer, a little more
			expect(
				contrast(
					overrides.userMessageBackgroundHover,
					colors.background,
				),
			).toBeGreaterThan(contrast(said, colors.background));
		}
	});

	test('everything that is read is read, on the ground and on what was written', () => {
		for (const colors of [LIGHT, DARK, PALE]) {
			const { overrides } = claudeTheme(colors);
			const grounds = [
				colors.background,
				overrides.userMessageBackground,
				overrides.userMessageBackgroundHover,
			];

			for (const ground of grounds) {
				expect(contrast(overrides.text, ground)).toBeGreaterThanOrEqual(
					4.5,
				);
				expect(
					contrast(overrides.inactive, ground),
				).toBeGreaterThanOrEqual(4.5);
			}

			for (const name of [
				'error',
				'permission',
				'success',
				'suggestion',
				'warning',
			])
				expect(
					contrast(overrides[name], colors.background),
				).toBeGreaterThanOrEqual(4.5);

			// what is drawn on a fill of the accent: the chip that is chosen
			expect(
				contrast(overrides.inverseText, overrides.suggestion),
			).toBeGreaterThanOrEqual(4.5);
			expect(
				contrast(overrides.promptBorder, colors.background),
			).toBeGreaterThanOrEqual(3);
		}
	});

	test('says every colour as `#rrggbb`, the only way its file is written', () => {
		for (const color of Object.values(claudeTheme(DARK).overrides))
			expect(color).toMatch(/^#[\da-f]{6}$/u);
	});
});
