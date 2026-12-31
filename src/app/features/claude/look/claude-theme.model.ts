import { type ClaudeTheme } from '../../../ipc/ipc.model.ts';
import { readable } from '../../themes/theme-tokens.model.ts';
import { mix } from '../../themes/theme.model.ts';

/*
 * The theme of Claude Code that follows the one of the app. Claude Code draws with a
 * theme of its own (a base, light or dark, and the colours that are changed in it):
 * here they are made from the colours the app wears, so what the person wrote is
 * marked with the accent of the app, its lines are the ones of the app, and nothing
 * is left dark on a light ground. The names are the ones Claude Code has for them.
 */

/** What text needs from its ground, and what an edge does (WCAG AA). */
const EDGE = 3;

/** The colours of the app a theme of Claude is made from, each as `#rrggbb`. */
export interface AppColors {
	accent: string;
	/** The ground of a terminal. */
	background: string;
	danger: string;
	foreground: string;
	isDark: boolean;
	/** The text that says less. */
	muted: string;
	success: string;
	warning: string;
}

/**
 * The theme of Claude Code for the colours of the app.
 *
 * @param colors - what the app wears now
 *
 * @returns the theme, as its file says it
 */
export const claudeTheme = ({
	accent,
	background,
	danger,
	foreground,
	isDark,
	muted,
	success,
	warning,
}: AppColors): ClaudeTheme => {
	const tint = (color: string, amount: number) =>
		mix(background, color, amount);
	// what the person wrote: a soft wash of the accent, a little more under the pointer
	const said = tint(accent, isDark ? 0.24 : 0.13);
	const saidHover = tint(accent, isDark ? 0.32 : 0.2);
	const grounds = [background, said, saidHover];
	const mark = readable(accent, [background]);

	return {
		base: isDark ? 'dark' : 'light',
		overrides: {
			bashMessageBackgroundColor: tint(foreground, 0.07),
			diffAdded: tint(success, 0.24),
			diffAddedDimmed: tint(success, 0.12),
			diffAddedWord: tint(success, 0.44),
			diffRemoved: tint(danger, 0.24),
			diffRemovedDimmed: tint(danger, 0.12),
			diffRemovedWord: tint(danger, 0.44),
			error: readable(danger, [background]),
			// its `❯`, and what it says quietly: read on what the person wrote too
			inactive: readable(muted, grounds),
			// what is drawn on a fill of the accent or of the text
			inverseText: background,
			memoryBackgroundColor: tint(foreground, 0.07),
			permission: mark,
			// the lines around where the person writes
			promptBorder: readable(tint(accent, 0.5), [background], EDGE),
			remember: mark,
			selectionBg: tint(accent, isDark ? 0.42 : 0.3),
			subtle: tint(foreground, 0.32),
			success: readable(success, [background]),
			suggestion: mark,
			text: readable(foreground, grounds),
			userMessageBackground: said,
			userMessageBackgroundHover: saidHover,
			warning: readable(warning, [background]),
		},
	};
};
