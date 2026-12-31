import { createContext } from 'react';

/** How what a pane shows is closed. */
export interface PaneClosing {
	/** What the button says when it is pointed at: its shortcut too. */
	hint: string;
	/** Closes the pane. */
	close: () => void;
	/** Tells that a bar has the button, until it is called back. */
	tellBar: () => () => void;
}

/**
 * How the pane around is closed. Without it, something else has the button: the bar over
 * each pane of a split tab, or the tab of a terminal.
 */
export const PaneCloseContext = createContext<PaneClosing | undefined>(
	undefined,
);
