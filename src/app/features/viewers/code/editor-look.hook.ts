import { useAtomValue } from 'jotai';
import { useEffect } from 'react';
import { configOf } from '../../../store/config.store.ts';
import { measureEditors, wearEditorLook } from './editor-look.ts';

/** Keeps every editor of the window as the settings say: their font, lines and cursor. */
export const useEditorLook = () => {
	const config = useAtomValue(configOf('editor', 'terminal', 'window'));
	const editor = config?.editor;
	const zoom = config?.window.contentZoom;
	const font = config?.terminal.fontFamily;

	useEffect(() => {
		if (editor) wearEditorLook(editor, font ?? '');
	}, [editor, font]);

	// the zoom of the content is on the page by now (TabPanes): their letters are others
	useEffect(measureEditors, [zoom]);
};
