import { useSetAtom } from 'jotai';
import { giveKeyboard } from '../terminal/terminal-focus.ts';
import { focusPaneAtom } from './workspace.store.ts';

/**
 * Goes to a pane, and gives it the keyboard even when it was the current one.
 *
 * @returns what goes to a pane, by its id
 */
export const useGoToPane = () => {
	const focusPane = useSetAtom(focusPaneAtom);

	return (paneId: string) => {
		focusPane(paneId);
		giveKeyboard(paneId);
	};
};
