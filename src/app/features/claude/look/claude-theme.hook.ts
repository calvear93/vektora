import { useEffect } from 'react';
import { ipc } from '../../../ipc/ipc.ts';
import { resolveColor } from '../../terminal/terminal.theme.ts';
import { useThemeCount } from '../../viewers/theme-count.hook.ts';
import { type AppColors, claudeTheme } from './claude-theme.model.ts';

/** What is taken where the tokens cannot be read (a spec has no canvas). */
const FALLBACK = {
	accent: '#4169e1',
	background: '#0f1117',
	danger: '#ff6b6b',
	foreground: '#e6e9f0',
	muted: '#8b93a7',
	success: '#4ade80',
	warning: '#fbbf24',
} as const;

/** The token of the kit each colour is read from. */
const TOKENS = {
	accent: '--ui-color-primary',
	background: '--ui-color-background',
	danger: '--ui-color-danger-text',
	foreground: '--ui-color-foreground',
	muted: '--ui-color-muted-foreground',
	success: '--ui-color-success-text',
	warning: '--ui-color-warning-text',
} as const satisfies Record<keyof typeof FALLBACK, string>;

/**
 * The colours the app wears now, as a theme of Claude takes them.
 *
 * @returns the colours, each `#rrggbb`
 */
export const readAppColors = (): AppColors => {
	const colors = Object.fromEntries(
		Object.entries(TOKENS).map(([name, token]) => [
			name,
			resolveColor(
				`var(${token})`,
				FALLBACK[name as keyof typeof FALLBACK],
			),
		]),
	) as Record<keyof typeof FALLBACK, string>;

	return {
		...colors,
		isDark: document.documentElement.dataset.theme !== 'light',
	};
};

/** The theme that was said last: the same one is not said twice. */
let said = '';

/**
 * Has the agents of Claude follow the theme of the app: its colours are said to the
 * core as the app starts and each time they change. The core keeps them for the
 * agents that start, and has the ones that run drawn again.
 */
export const useClaudeTheme = () => {
	const count = useThemeCount();

	useEffect(() => {
		const theme = claudeTheme(readAppColors());
		const text = JSON.stringify(theme);

		if (text === said) return;

		said = text;
		// it is how Claude looks, not what the person is doing: a failure is not told
		void ipc()
			.claude.wearTheme(theme)
			.catch(() => {
				said = '';
			});
	}, [count]);
};
