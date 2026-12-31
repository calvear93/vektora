import { toast } from '#libs/ui-core';
import { type EditorView } from '@codemirror/view';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type TextAction } from '../../shortcuts/text-actions.ts';
import { changeText } from './text-tools.ts';

/**
 * What changes the text of an editor for the person, and tells it when it cannot.
 *
 * @returns what does an action in an editor, which has the keyboard after it
 */
export const useChangeText = () => {
	const { failed } = useAppTexts().viewers.tools.text;

	return (view: EditorView, action: TextAction) => {
		if (!changeText(view, action) && !view.state.readOnly)
			toast(failed, { tone: 'warning' });
		view.focus();
	};
};
