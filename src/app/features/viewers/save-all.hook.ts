import { useStore } from 'jotai';
import { editsAtom, saveEditsAtom } from '../data/edit/edits.store.ts';
import { type Pane } from '../workspace/tabs.model.ts';
import { workspaceAtom } from '../workspace/workspace.store.ts';
import { saveDocumentAtom } from './documents.store.ts';

/**
 * Saves what some panes have changed, before they are closed.
 *
 * @returns what saves them, and gives the ones that still have changes: a draft, which
 * has no file yet, a file that could not be written, or rows of a database in production,
 * that are only saved from their editor
 */
export const useSaveAll = () => {
	const store = useStore();
	const panesOf = (ids: ReadonlySet<string>): Pane[] =>
		store
			.get(workspaceAtom)
			.tabs.flatMap(({ panes }) => panes)
			.filter(({ id, isDirty }) => ids.has(id) && isDirty);

	return async (paneIds: readonly string[]): Promise<string[]> => {
		const ids = new Set(paneIds);

		await Promise.all(
			panesOf(ids).map(async ({ id, kind }) => {
				if (kind !== 'query') return store.set(saveDocumentAtom, id);
				if (!store.get(editsAtom)[id]?.ask.isProduction)
					await store.set(saveEditsAtom, id);
			}),
		);

		return panesOf(ids).map(({ title }) => title);
	};
};
