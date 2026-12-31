import { atom } from 'jotai';

/** How the last command of a terminal went. */
export interface LastCommand {
	/** How long it took, in milliseconds. */
	elapsed: number;
	/** What it ended with; nothing when its shell does not tell. */
	code?: number;
}

/** The last command of each terminal whose shell marks where one ends, by its pane. */
export const lastCommandsAtom = atom<Record<string, LastCommand>>({});
