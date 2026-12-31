import { useDialogs } from '#libs/ui-core';
import { useAtom, useSetAtom, useStore } from 'jotai';
import { useEffect, useRef } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { nameOf } from '../files/files.model.ts';
import {
	documentsAtom,
	reloadDocumentAtom,
	saveConflictsAtom,
	saveDocumentAtom,
} from './documents.store.ts';

/**
 * Asks which stays when a file was changed on disk, by an agent or another program,
 * after it was opened here and before it is saved: nothing either wrote is lost unasked.
 *
 * @returns nothing to draw
 */
export const SaveConflictPrompt = () => {
	const texts = useAppTexts().viewers;
	const dialogs = useDialogs();
	const store = useStore();
	const [asked, setAsked] = useAtom(saveConflictsAtom);
	const save = useSetAtom(saveDocumentAtom);
	const reload = useSetAtom(reloadDocumentAtom);
	const isAsking = useRef(false);
	const [next] = asked;

	useEffect(() => {
		if (!next || isAsking.current) return;

		isAsking.current = true;

		void (async () => {
			const held = store.get(documentsAtom)[next];
			const chosen = held
				? await dialogs.choose({
						message: texts.changedOutsideHint,
						title: texts.changedOutside(nameOf(held.path)),
						tone: 'warning',
						options: [
							{
								label: texts.changedOutsideReload,
								value: 'reload' as const,
							},
							{
								label: texts.changedOutsideOverwrite,
								tone: 'danger' as const,
								value: 'overwrite' as const,
							},
						],
					})
				: undefined;

			if (chosen === 'overwrite') await save(next, true);
			if (chosen === 'reload') await reload(next);

			isAsking.current = false;
			setAsked((queue) => queue.filter((id) => id !== next));
		})();
		// only a new question starts one: the stores are read as they are then
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [next]);

	return null;
};
