import { atom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { workspaceAtom } from '../../workspace/workspace.store.ts';
import { type Draft, EMPTY_DRAFT } from './composer.model.ts';

/** The panes whose agent is being written a message. */
export const composersAtom = atom<ReadonlySet<string>>(new Set<string>());

/** Whether Enter sends the message, or the key with Shift does; remembered. */
export const enterSendsAtom = atomWithStorage('vektora.composer-enter', true);

/**
 * What was written to each agent and not sent, by pane. Of this window and this run: a
 * pane is in one window, and its agent does not come back with the next run, so kept in
 * the storage it was written at every key for nothing, and each window dropped the
 * drafts of the others.
 */
const keptDraftsAtom = atom<Record<string, Draft>>({});

/** What was written to each agent and not sent. */
export const draftsAtom = atom((get) => get(keptDraftsAtom));

/** Changes what is written to an agent; the drafts of panes that are gone go too. */
export const draftAtom = atom(
	null,
	(
		get,
		set,
		{ paneId, change }: { paneId: string; change: (draft: Draft) => Draft },
	) => {
		const drafts = get(keptDraftsAtom);
		const next = change(drafts[paneId] ?? EMPTY_DRAFT);
		const panes = new Set(
			get(workspaceAtom).tabs.flatMap((tab) =>
				tab.panes.map(({ id }) => id),
			),
		);

		set(
			keptDraftsAtom,
			Object.fromEntries(
				Object.entries({ ...drafts, [paneId]: next }).filter(
					([id, draft]) =>
						panes.has(id) &&
						(draft.text !== '' || draft.files.length > 0),
				),
			),
		);
	},
);

/** Opens the message of an agent, or closes it: what is written stays. */
export const toggleComposerAtom = atom(
	null,
	(get, set, { paneId, isOpen }: { paneId: string; isOpen?: boolean }) => {
		const open = new Set(get(composersAtom));

		if (isOpen ?? !open.has(paneId)) open.add(paneId);
		else open.delete(paneId);

		set(composersAtom, open);
	},
);

/** How many messages are gone back to. */
const SENT_KEPT = 50;

/**
 * What was sent to the agents, the last one at the end. It is not written down: the
 * tool of the agent keeps its own.
 */
export const sentAtom = atom<readonly string[]>([]);

/** Writes down a message that was sent. */
export const keepSentAtom = atom(null, (_get, set, text: string) => {
	if (text.trim() !== '')
		set(sentAtom, (sent) =>
			[...sent.filter((one) => one !== text), text].slice(-SENT_KEPT),
		);
});
