import { type Hotkey, useHotkeys } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { useEffect, useEffectEvent } from 'react';
import { configOf } from '../../store/config.store.ts';
import { useGitCommands } from '../git/git-commands.hook.ts';
import { useAppActions } from './actions.hook.ts';
import { tabsLayoutAtom } from '../workspace/workspace.store.ts';
import { type Action, heardBindings, keysOf, REPEATED } from './keybindings.ts';

/**
 * The keyboard shortcuts of the app, from the settings. They work while a terminal
 * has the keyboard: the terminal leaves them to the page.
 *
 * @returns nothing to draw
 */
export const Shortcuts = () => {
	const isAcross = useAtomValue(tabsLayoutAtom) === 'top';
	const bindings = heardBindings(
		useAtomValue(configOf('keybindings'))?.keybindings ?? {},
		isAcross,
	);
	const actions = useAppActions();
	const git = useGitCommands();
	// paste is the browser's own: it pastes into the field that has the keyboard
	const handlers: Partial<Record<Action, () => void>> = {
		answerNext: actions.answerNext,
		closePane: actions.closePane,
		copy: actions.copy,
		newAgent: actions.newAgent,
		nextAgent: actions.nextAgent,
		nextTab: actions.nextTab,
		nextTabAcross: actions.nextTab,
		previousTab: actions.previousTab,
		previousTabAcross: actions.previousTab,
		switchTab: () => actions.switchTab(1),
		switchTabBack: () => actions.switchTab(-1),
		...Object.fromEntries(
			[1, 2, 3, 4, 5, 6, 7, 8, 9].map((place) => [
				`goToTab${place}`,
				() => actions.goToTab(place),
			]),
		),
		prompts: actions.prompts,
		reopenTab: actions.reopenTab,
		starTab: actions.starTab,
		toggleAgents: actions.toggleAgents,
		toggleBottomBar: actions.toggleBottomBar,
		toggleData: actions.toggleData,
		toggleFiles: actions.toggleFiles,
		toggleGit: actions.toggleGit,
		toggleHttp: actions.toggleHttp,
		toggleLeftBar: actions.toggleLeftBar,
		toggleRightBar: actions.toggleRightBar,
		zoomIn: actions.zoomIn,
		zoomOut: actions.zoomOut,
		zoomPane: actions.zoomPane,
		zoomReset: actions.zoomReset,
		goToFile: () => actions.search('files'),
		newTab: () => actions.newTab(),
		palette: () => actions.search('commands'),
		quickOpen: () => actions.search(),
		settings: () => actions.settings(),
		split: () => actions.split(),
		// left to the page when there is no agent to write to
		...(actions.compose && { compose: actions.compose }),
		...(actions.scrollToEnd && { scrollToEnd: actions.scrollToEnd }),
		// left to the page when there is nothing to format
		...(actions.formatDocument && {
			formatDocument: actions.formatDocument,
		}),
		// last: a key the person gave to another action stays with it
		openRecent: () => actions.search('recent'),
		findText: () => actions.search('text'),
		findAgents: () => actions.search('agents'),
		findOpen: () => actions.search('open'),
		findGit: () => actions.search('git'),
		findSettings: () => actions.search('settings'),
		goBack: () => actions.stepVisit(-1),
		goForward: () => actions.stepVisit(1),
		...(git && {
			gitFetch: git.fetch,
			gitFetchAll: git.fetchAll,
			...(git.pull && { gitPull: git.pull }),
			...(git.push && { gitPush: git.push }),
			...(git.sync && { gitSync: git.sync }),
		}),
	};
	const hotkeys: Hotkey[] = Object.entries(handlers).flatMap(
		([action, onPress]) =>
			keysOf(bindings, action as Action).map((keys) => ({
				editable: true,
				keys,
				// a key that is held does not open a terminal after another
				onPress: (event: KeyboardEvent) => {
					if (!event.repeat || REPEATED.has(action as Action))
						onPress();
				},
			})),
	);

	useHotkeys(hotkeys);

	const stepVisit = useEffectEvent(({ button, target }: MouseEvent) => {
		// the files go through their folders with them, and a dialog is answered first
		if (
			!(target instanceof Element) ||
			target.closest('[data-view="files"], dialog') ||
			document.querySelector('dialog[open]')
		)
			return;

		actions.stepVisit(button === 3 ? -1 : 1);
	});

	// the window has a history of its own, of what its frames went through: going back
	// in it would leave the app where nobody asked. The buttons at the side of a mouse go
	// through what was on show
	useEffect(() => {
		const stay = (event: KeyboardEvent | MouseEvent) => {
			const isBack =
				event instanceof KeyboardEvent
					? event.altKey &&
						(event.key === 'ArrowLeft' ||
							event.key === 'ArrowRight')
					: event.button === 3 || event.button === 4;

			if (!isBack) return;

			event.preventDefault();
			if (event instanceof MouseEvent) stepVisit(event);
		};

		window.addEventListener('keydown', stay);
		window.addEventListener('mouseup', stay);

		return () => {
			window.removeEventListener('keydown', stay);
			window.removeEventListener('mouseup', stay);
		};
	}, []);

	return null;
};
