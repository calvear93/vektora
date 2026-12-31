import { atom } from 'jotai';
import { type Ask } from '../../../ipc/ipc.model.ts';
import { workspaceAtom } from '../../workspace/workspace.store.ts';
import { focusPaneAtom } from '../../workspace/workspace.store.ts';
import { windowAsksAtom } from '../asks/asks.store.ts';
import { putAtom } from '../drive/drive.store.ts';
import {
	isProposal,
	proposalPaneOf,
	type SeenDocument,
	twinOf,
} from './editor.model.ts';

/** The terminals whose Claude has the app as its editor. */
export const editorPanesAtom = atom<ReadonlySet<string>>(new Set<string>());

/** The terminals the person does not share what they look at with. */
export const unsharedAtom = atom<ReadonlySet<string>>(new Set<string>());

/** The terminals that were told what the person looks at now. */
export const toldEditorsAtom = atom<ReadonlySet<string>>(new Set<string>());

/** The file the person looks at, or looked at last while it is open. */
export const seenDocumentAtom = atom<SeenDocument | null>(null);

/** The edits that wait, by the terminal they are from: the oldest of each. */
export const proposalsAtom = atom((get) => {
	const first = new Map<string, Ask>();

	for (const ask of get(windowAsksAtom))
		if (isProposal(ask) && !first.has(ask.paneId))
			first.set(ask.paneId, ask);

	return first;
});

/** The panes edits are looked at in that are open. */
export const proposalPanesAtom = atom((get) =>
	get(workspaceAtom)
		.tabs.flatMap(({ panes }) => panes)
		.filter(({ kind }) => kind === 'proposal')
		.map(({ id }) => id),
);

/** Opens the pane the edits of a terminal are looked at in, beside it. */
export const openProposalAtom = atom(
	null,
	(_get, set, { paneId, title }: { paneId: string; title: string }) =>
		set(putAtom, {
			besideId: paneId,
			isUnder: false,
			pane: {
				id: proposalPaneOf(paneId),
				kind: 'proposal',
				launch: { args: [], command: '' },
				title,
			},
		}),
);

/** Goes to the differences of an edit, opening them again when the person closed them. */
export const goToProposalAtom = atom(
	null,
	(get, set, about: { paneId: string; title: string }) => {
		const id = proposalPaneOf(about.paneId);

		if (!get(proposalPanesAtom).includes(id)) set(openProposalAtom, about);
		set(focusPaneAtom, id);
	},
);

/** The differences of an edit that has a card, and whether they are on show. */
export const differencesOfAtom = atom((get) => (ask: Ask) => {
	const twin = twinOf(get(windowAsksAtom), ask);

	// only the oldest of a terminal is in its pane
	return twin && get(proposalsAtom).get(ask.paneId)?.id === twin.id
		? {
				ask: twin,
				isOpen: get(proposalPanesAtom).includes(
					proposalPaneOf(ask.paneId),
				),
			}
		: undefined;
});
