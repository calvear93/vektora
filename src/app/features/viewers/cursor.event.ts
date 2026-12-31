/** Where the cursor of an editor is: lines and columns are counted from 1. */
export interface EditorCursor {
	column: number;
	line: number;
	/** The lines that are chosen, when some are. */
	chosen?: { from: number; to: number };
	/** What is selected: where, from 0, and its text, taken when it is asked for. */
	selection?: {
		end: [number, number];
		start: [number, number];
		text: () => string;
	};
	/** The file it is in. */
	path: string;
}

/** What an editor says on the page when its cursor moves, with an `EditorCursor`. */
export const EDITOR_CURSOR = 'vektora:editor-cursor';
