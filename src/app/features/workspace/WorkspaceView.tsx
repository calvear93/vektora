import { useAtomValue } from 'jotai';
import { useEffect } from 'react';
import { configOf } from '../../store/config.store.ts';
import { useClaudeTheme } from '../claude/look/claude-theme.hook.ts';
import { onDemand } from '../system/on-demand.tsx';
import { allSessions } from '../terminal/terminal.registry.ts';
import { lendKeyboard } from '../terminal/terminal-focus.ts';
import {
	readTerminalTheme,
	THEME_ATTRIBUTES,
} from '../terminal/terminal.theme.ts';
import { useContentZoom, useWheelZoom } from './content-zoom.hook.ts';
import { TabPanes } from './TabPanes.tsx';
import { mainTab } from './tabs.model.ts';
import { activePaneAtom, workspaceAtom } from './workspace.store.ts';
import { useSpareShell } from './SpareShell.tsx';
import { zoomedTerminal } from './zoom.model.ts';

const HomeView = onDemand(
	async () => (await import('../home/HomeView.tsx')).HomeView,
);

/**
 * What the tab on show has, or the home view without one. Only it is on the page, and
 * the ones in the bars: the terminals of the others keep running off it.
 *
 * @returns workspace view
 */
export const WorkspaceView = () => {
	const workspace = useAtomValue(workspaceAtom);
	const config = useAtomValue(configOf('terminal'));
	const terminal = config?.terminal;
	const { zoom } = useContentZoom();
	const tab = mainTab(workspace);

	useWheelZoom();
	useSpareShell();
	// the agents of Claude are drawn with the colours of the app
	useClaudeTheme();

	// every terminal follows the settings and the zoom of the content, the hidden
	// ones too
	useEffect(() => {
		if (!terminal) return;

		const drawn = zoomedTerminal({
			terminal,
			window: { contentZoom: zoom },
		});

		for (const session of allSessions()) session.configure(drawn);
	}, [terminal, zoom]);

	// and the colours of the app, when the person changes its theme or its accent
	useEffect(() => {
		const observer = new MutationObserver(() => {
			const theme = readTerminalTheme();

			for (const session of allSessions()) session.paint(theme);
		});

		observer.observe(document.documentElement, {
			attributeFilter: [...THEME_ATTRIBUTES],
		});

		return () => observer.disconnect();
	}, []);

	const activePaneId = useAtomValue(activePaneAtom)?.id;

	// back in the window, or out of a dialog whose opener is gone, with nothing holding
	// the keyboard: the terminal does
	useEffect(() => {
		if (!activePaneId) return;

		const listening = new AbortController();
		const takeBack = () => {
			if (document.activeElement === document.body)
				lendKeyboard(activePaneId);
		};

		window.addEventListener('focus', takeBack, {
			signal: listening.signal,
		});
		// once the dialog has given the focus back, if it had to whom
		const leaving = new MutationObserver((changes) => {
			// everything that leaves the page is told here, the lines of a terminal and
			// the rows of a list too: only with the keyboard on nothing is it looked at
			if (document.activeElement !== document.body) return;

			const hasLeft = changes.some(({ removedNodes }) =>
				[...removedNodes].some(
					(node) =>
						node instanceof Element &&
						(node.matches('dialog') ||
							node.querySelector('dialog')),
				),
			);

			if (hasLeft) requestAnimationFrame(takeBack);
		});

		leaving.observe(document.body, { childList: true, subtree: true });

		return () => {
			listening.abort();
			leaving.disconnect();
		};
	}, [activePaneId]);

	if (!tab) return <HomeView />;

	return <TabPanes place='main' tab={tab} />;
};
