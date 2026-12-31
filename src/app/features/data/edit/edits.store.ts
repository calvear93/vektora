import { atom } from 'jotai';
import { type DbError, type DbRowChange, type DbStep } from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import {
	updatePaneAtom,
	workspaceAtom,
} from '../../workspace/workspace.store.ts';
import { dbErrorOf } from '../engines.ts';
import { countEdits, NO_EDITS, type RowEdits } from './edit.model.ts';

/** What the core is asked, once the person says so. */
export interface EditAsk {
	changes: DbRowChange[];
	/** The connection. */
	connectionId: string;
	database: string | undefined;
	/** Whether others depend on it: nothing is saved there without being asked. */
	isProduction: boolean;
	path: DbStep[];
	/** The row that each change is of. */
	places: readonly number[];
}

/** What was changed in an editor of a database, and how it goes. */
export interface EditState {
	ask: EditAsk;
	edits: RowEdits;
	isSaving?: boolean;
	/** Why it was not saved, and the row it is about when it is one. */
	problem?: { error: DbError; place?: number };
}

/** The changes nobody saved yet, by the pane of their editor. */
export const editsAtom = atom<Readonly<Record<string, EditState>>>({});

/** Keeps the changes of an editor. Its tab says that there are, and asks to be closed. */
export const setEditsAtom = atom(
	null,
	(
		get,
		set,
		{
			ask,
			edits,
			paneId,
		}: { edits: RowEdits; paneId: string; ask?: EditAsk },
	) => {
		const isDirty = ask !== undefined && countEdits(edits) > 0;
		const { [paneId]: _before, ...others } = get(editsAtom);

		set(editsAtom, isDirty ? { ...others, [paneId]: { ask, edits } } : others);

		const pane = get(workspaceAtom)
			.tabs.flatMap(({ panes }) => panes)
			.find(({ id }) => id === paneId);

		if (pane && Boolean(pane.isDirty) !== isDirty)
			set(updatePaneAtom, { change: { isDirty }, paneId });
	},
);

/** Lets go of what was changed in an editor. */
export const dropEditsAtom = atom(null, (_get, set, paneId: string) =>
	set(setEditsAtom, { edits: NO_EDITS, paneId }),
);

/** Saves the changes of an editor, all or none. Gives whether they were. */
export const saveEditsAtom = atom(
	null,
	async (get, set, paneId: string): Promise<boolean> => {
		const state = get(editsAtom)[paneId];

		if (!state || state.isSaving) return false;

		const { ask, edits } = state;

		const end = (problem: EditState['problem']) => {
			// it may have been closed meanwhile
			if (get(editsAtom)[paneId])
				set(editsAtom, {
					...get(editsAtom),
					[paneId]: { ask, edits, problem },
				});

			return false;
		};

		set(editsAtom, {
			...get(editsAtom),
			[paneId]: { ask, edits, isSaving: true },
		});

		try {
			const outcome = await ipc().data.edit({
				changes: ask.changes,
				database: ask.database,
				editor: paneId,
				id: ask.connectionId,
				path: ask.path,
			});

			if (outcome.type === 'failed')
				return end({
					error: outcome.error,
					place:
						outcome.at === undefined
							? undefined
							: ask.places[outcome.at],
				});
		} catch (error) {
			return end({ error: dbErrorOf(error) });
		}

		set(dropEditsAtom, paneId);

		return true;
	},
);
