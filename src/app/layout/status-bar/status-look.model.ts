import { type WindowConfig } from '../../ipc/ipc.model.ts';

/** The memory in use: all of it in one figure, or the app apart from its terminals. */
export const MEMORY_FIGURES = ['together', 'apart'] as const;
/** When the zoom is there: always, or only while it is not at its usual size. */
export const ZOOM_SHOWN = ['always', 'changed'] as const;
/** When the link with Claude is there: always, or only while something is to be put right. */
export const CLAUDE_SHOWN = ['problem', 'always'] as const;

/** What the person chose of how the status bar tells things. */
export interface StatusLook {
	claude: (typeof CLAUDE_SHOWN)[number];
	/** Whether the folder of the current pane is beside its branch. */
	folder: boolean;
	memory: (typeof MEMORY_FIGURES)[number];
	zoom: (typeof ZOOM_SHOWN)[number];
}

/**
 * How the status bar tells things, by what the settings say: what they do not name well
 * is as it comes.
 *
 * @param written - what the settings say
 *
 * @returns its look
 */
export const readStatusLook = (
	written: Partial<WindowConfig['statusBar']> | undefined,
): StatusLook => ({
	claude: written?.claude === 'always' ? 'always' : 'problem',
	folder: written?.folder ?? false,
	memory: written?.memory === 'apart' ? 'apart' : 'together',
	zoom: written?.zoom === 'changed' ? 'changed' : 'always',
});
