import { atom } from 'jotai';
import { type ClaudeChoice } from './claude-choice.model.ts';
import { type ClaudeOffers } from './claude-offers.model.ts';
import { type ClaudeSessions } from './claude-sessions.model.ts';

/** What Claude Code asks by itself in each terminal, by its pane. */
export const choicesAtom = atom<Record<string, ClaudeChoice>>({});

/** Tells what Claude Code asks in a terminal, or that it does not any more. */
export const tellChoiceAtom = atom(
	null,
	(
		get,
		set,
		{ choice, paneId }: { paneId: string; choice?: ClaudeChoice },
	) => {
		const { [paneId]: _gone, ...others } = get(choicesAtom);

		set(choicesAtom, choice ? { ...others, [paneId]: choice } : others);
	},
);

/** The conversations Claude Code offers to go on with in each terminal, by its pane. */
export const sessionListsAtom = atom<Record<string, ClaudeSessions>>({});

/** Tells the conversations Claude Code offers in a terminal, or that it does not any more. */
export const tellSessionsAtom = atom(
	null,
	(
		get,
		set,
		{ list, paneId }: { paneId: string; list?: ClaudeSessions },
	) => {
		const { [paneId]: _gone, ...others } = get(sessionListsAtom);

		set(sessionListsAtom, list ? { ...others, [paneId]: list } : others);
	},
);

/** What Claude Code offers in each terminal while something is named, by its pane. */
export const offerListsAtom = atom<Record<string, ClaudeOffers>>({});

/** Tells what Claude Code offers in a terminal, or that it does not any more. */
export const tellOffersAtom = atom(
	null,
	(get, set, { list, paneId }: { paneId: string; list?: ClaudeOffers }) => {
		const { [paneId]: _gone, ...others } = get(offerListsAtom);

		set(offerListsAtom, list ? { ...others, [paneId]: list } : others);
	},
);
