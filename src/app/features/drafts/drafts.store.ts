import { atom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { type AgentAnswer } from '../../ipc/ipc.model.ts';
import { type Draft, draftsOf } from './drafts.model.ts';

/** How many are held of each terminal: the ones that may still be on its screen. */
const HELD = 60;

/** What there is to copy of what the Claude of a terminal answered. */
interface PaneDrafts {
	/** All of them, the last answer at the end. */
	all: readonly Draft[];
	/** Whether the last ones were not looked at yet. */
	isNew: boolean;
	/** The quotes of the last answer that had any: what the bar tells of. */
	ready: readonly Draft[];
}

let count = 0;

/** What there is to copy for each agent, or terminal where Claude was opened by hand. */
export const draftsAtom = atom<Readonly<Record<string, PaneDrafts>>>({});

/** Holds what there is to copy in an answer. */
export const answeredAtom = atom(null, (get, set, answer: AgentAnswer) => {
	const known = new Set(
		get(draftsAtom)[answer.id]?.all.map(
			({ kind, markdown }) => `${kind}\n${markdown}`,
		),
	);
	// a plan is told when it is shown and when its turn ends
	const drafts = draftsOf(answer.text, `d${++count}`).filter(
		({ kind, markdown }) => !known.has(`${kind}\n${markdown}`),
	);
	const ready = drafts.filter(({ kind }) => kind === 'quote');

	if (drafts.length === 0) return;

	set(draftsAtom, (panes) => {
		const before = panes[answer.id];
		const hasReady = ready.length > 0;

		return {
			...panes,
			[answer.id]: {
				all: [...(before?.all ?? []), ...drafts].slice(-HELD),
				isNew:
					(hasReady && !answer.isPast) || (before?.isNew ?? false),
				ready: hasReady ? ready : (before?.ready ?? []),
			},
		};
	});
});

/** Whether the code and the tables have their button too, besides the quotes. */
export const copyBlocksAtom = atomWithStorage('vektora.copy-blocks', true);

/** The draft that is looked at, and the ones beside it. */
export interface DraftPreview {
	at: number;
	drafts: readonly Draft[];
}

/** The preview that is open; nothing when none is. */
export const draftPreviewAtom = atom<DraftPreview | null>(null);

/** Opens the preview of a draft, or of the ones the bar tells of. */
export const previewDraftAtom = atom(
	null,
	(get, set, { draft, id }: { draft?: Draft; id: string }) => {
		const held = get(draftsAtom)[id];

		// one that was read from the screen is of no answer that was told
		if (!held) {
			if (draft) set(draftPreviewAtom, { at: 0, drafts: [draft] });

			return;
		}

		const at = draft ? held.ready.indexOf(draft) : 0;

		set(
			draftPreviewAtom,
			draft && at === -1
				? { at: 0, drafts: [draft] }
				: { at, drafts: held.ready },
		);
		set(draftsAtom, (panes) => ({
			...panes,
			[id]: { ...held, isNew: false },
		}));
	},
);
