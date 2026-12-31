import { useEffect, useState } from 'react';
import { EDITOR_CURSOR, type EditorCursor } from './cursor.event.ts';

/**
 * The line the cursor of the editor of a file is on, while it is written or read.
 *
 * @param path - the file
 *
 * @returns the line, from one; nothing until the keyboard is in its editor
 */
export const useCursorLine = (path: string) => {
	const [at, setAt] = useState<{ line: number; path: string }>();

	useEffect(() => {
		const listener = ((event: CustomEvent<EditorCursor>) => {
			const { line, path: file } = event.detail;

			if (file === path) setAt({ line, path });
		}) as EventListener;

		globalThis.addEventListener(EDITOR_CURSOR, listener);

		return () => globalThis.removeEventListener(EDITOR_CURSOR, listener);
	}, [path]);

	return at?.path === path ? at.line : undefined;
};
