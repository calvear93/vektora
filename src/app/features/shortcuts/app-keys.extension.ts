import { type Extension, Prec } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { getDefaultStore } from 'jotai';
import { configAtom } from '../../store/config.store.ts';
import { isAppKey } from './keybindings.ts';

/**
 * Leaves the shortcuts of the app to the app while an editor has the keyboard: the editor
 * has uses of its own for some of them (Ctrl+Shift+K deletes a line), and both would run.
 * The key goes on to the page, which is where the app listens.
 *
 * @returns the extension, for any editor
 */
export const appKeys = (): Extension =>
	Prec.highest(
		EditorView.domEventHandlers({
			keydown: (event) =>
				isAppKey(
					getDefaultStore().get(configAtom)?.keybindings ?? {},
					event,
				),
		}),
	);
