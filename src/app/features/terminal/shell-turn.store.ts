import { atom } from 'jotai';

/**
 * What a shell did: it started, it drew its prompt, or it was sent a line and given a
 * moment to run it.
 */
export type ShellMove = 'prompt' | 'sent' | 'started';

/** How far a shell went. */
export interface ShellTurn {
	/** How many times it may have changed: another number is another moment. */
	count: number;
	/** Whether it tells when it draws its prompt: a line that is sent says nothing then. */
	tellsPrompt: boolean;
}

/** How far the shell of each terminal went, by its pane. */
export const shellTurnsAtom = atom<Record<string, ShellTurn>>({});

/** Takes note of what a shell did, for who reads something of it once it is done. */
export const shellMovedAtom = atom(
	null,
	(get, set, paneId: string, move: ShellMove) => {
		const turns = get(shellTurnsAtom);
		const { count, tellsPrompt } = turns[paneId] ?? {
			count: 0,
			tellsPrompt: false,
		};

		// its prompt says better when the line ended
		if (move === 'sent' && tellsPrompt) return;

		set(shellTurnsAtom, {
			...turns,
			[paneId]: {
				count: count + 1,
				tellsPrompt: tellsPrompt || move === 'prompt',
			},
		});
	},
);
