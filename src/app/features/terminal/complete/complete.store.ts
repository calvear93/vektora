import { atom } from 'jotai';
import { type Completion } from './completer.ts';

/** What is suggested in each terminal while a line is written, by its pane. */
export const completionsAtom = atom<Record<string, Completion>>({});

/** Tells what is suggested in a terminal, or that nothing is any more. */
export const tellCompletionAtom = atom(
	null,
	(
		get,
		set,
		{ completion, paneId }: { paneId: string; completion?: Completion },
	) => {
		const { [paneId]: _gone, ...others } = get(completionsAtom);

		set(
			completionsAtom,
			completion ? { ...others, [paneId]: completion } : others,
		);
	},
);
