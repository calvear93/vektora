import { toast, useDialogs } from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useRef } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import {
	closePaneAtom,
	closeTabAtom,
	unsavedAtom,
	workspaceAtom,
} from '../workspace/workspace.store.ts';
import { useSaveAll } from './save-all.hook.ts';

/**
 * Asks before a file with changes that are not saved is closed: nothing typed is
 * thrown away unasked.
 *
 * @returns nothing to draw
 */
export const UnsavedPrompt = () => {
	const texts = useAppTexts().viewers;
	const closing = useAppTexts().closing;
	const saveAll = useSaveAll();
	const dialogs = useDialogs();
	const [asked, setAsked] = useAtom(unsavedAtom);
	const workspace = useAtomValue(workspaceAtom);
	const closePane = useSetAtom(closePaneAtom);
	const closeTab = useSetAtom(closeTabAtom);
	const isAsking = useRef(false);
	const [next] = asked;

	useEffect(() => {
		if (!next || isAsking.current) return;

		isAsking.current = true;

		const panes = workspace.tabs
			.filter(({ id }) => next.kind === 'pane' || id === next.id)
			.flatMap(({ panes: all }) => all)
			.filter(({ id }) => next.kind === 'tab' || id === next.id);
		const unsaved = panes.filter(({ isDirty }) => isDirty);
		const names = unsaved.map(({ title }) => title).join(', ');

		void (async () => {
			const chosen =
				names === ''
					? ('discard' as const)
					: await dialogs.choose({
							message: texts.discardHint,
							title: texts.discardOf(names),
							tone: 'warning',
							options: [
								{ label: closing.save, value: 'save' as const },
								{
									label: texts.discard,
									tone: 'danger' as const,
									value: 'discard' as const,
								},
							],
						});
			// what could not be saved stays open, with the reason
			const left =
				chosen === 'save'
					? await saveAll(unsaved.map(({ id }) => id))
					: [];

			if (left.length > 0)
				toast(closing.stillUnsaved(left.join(', ')), {
					tone: 'danger',
				});

			const isSure = chosen !== undefined && left.length === 0;

			if (isSure && next.kind === 'pane') closePane(next.id, true);
			if (isSure && next.kind === 'tab') closeTab(next.id, true);

			isAsking.current = false;
			setAsked((queue) => queue.slice(1));
		})();
		// only a new question starts one: the workspace is read as it is then
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [next]);

	return null;
};
