import { copyLineDown } from '@codemirror/commands';
import { selectNextOccurrence } from '@codemirror/search';
import { EditorSelection, type Extension, Prec } from '@codemirror/state';
import { type Command, EditorView } from '@codemirror/view';
import { getDefaultStore } from 'jotai';
import { type EditorConfig } from '../../../ipc/ipc.model.ts';
import { configAtom, updateConfigAtom } from '../../../store/config.store.ts';
import {
	EDITOR_ACTIONS,
	type EditorAction,
	isKeyOf,
} from '../../shortcuts/keybindings.ts';
import {
	ALL_TEXT_ACTIONS,
	type TextAction,
} from '../../shortcuts/text-actions.ts';
import { goToChange } from './change-gutter.extension.ts';

/**
 * Writes again what is chosen, after it; the whole line where nothing is.
 *
 * @param view - the editor
 *
 * @returns whether it could
 */
export const duplicate: Command = (view) => {
	const { state } = view;

	if (state.readOnly) return false;
	if (state.selection.ranges.every(({ empty }) => empty))
		return copyLineDown(view);

	view.dispatch(
		state.changeByRange(({ from, to }) => ({
			changes: { from: to, insert: state.sliceDoc(from, to) },
			// the copy is what is chosen, to go on from it
			range: EditorSelection.range(to, to + (to - from)),
		})),
		{ scrollIntoView: true, userEvent: 'input.copyline' },
	);

	return true;
};

/** Turns an option of the editors on or off, for all of them. */
const turn = (name: keyof EditorConfig): Command => {
	return () => {
		void getDefaultStore().set(updateConfigAtom, (config) => ({
			...config,
			editor: { ...config.editor, [name]: !config.editor[name] },
		}));

		return true;
	};
};

const COMMANDS: Record<Exclude<EditorAction, 'formatHere'>, Command> = {
	duplicate,
	nextChange: goToChange(1),
	nextMatch: selectNextOccurrence,
	previousChange: goToChange(-1),
	toggleAuthors: turn('authorColumn'),
	toggleChanges: turn('inlineChanges'),
};

/**
 * What an editor does with the shortcuts of its text tools, which have none until the
 * person gives them one.
 *
 * @param onText - does one of them
 *
 * @returns the extension
 */
export const textActions = (
	onText: (view: EditorView, action: TextAction) => void,
): Extension =>
	Prec.highest(
		EditorView.domEventHandlers({
			keydown: (event, view) => {
				const keys = getDefaultStore().get(configAtom)?.keybindings;
				const action =
					keys &&
					ALL_TEXT_ACTIONS.find((name) => isKeyOf(keys, name, event));

				if (!action) return false;

				onText(view, action);

				return true;
			},
		}),
	);

/**
 * What an editor does with the shortcuts of the settings while it has the keyboard, over
 * the uses it has of its own for the same keys.
 *
 * @param onFormat - formats the text; the key is left alone without it
 *
 * @returns the extension
 */
export const editorActions = (onFormat?: () => void): Extension =>
	Prec.highest(
		EditorView.domEventHandlers({
			keydown: (event, view) => {
				const keys = getDefaultStore().get(configAtom)?.keybindings;
				const action =
					keys &&
					EDITOR_ACTIONS.find((name) => isKeyOf(keys, name, event));

				if (!action) return false;
				if (action === 'formatHere') {
					onFormat?.();

					return Boolean(onFormat);
				}

				// the key is the editor's even where there is nothing to do with it: the
				// page has uses of its own for some (a mark in the browser)
				COMMANDS[action](view);

				return true;
			},
		}),
	);
