import { toast } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { toldPanesAtom } from '../agents/agents.store.ts';
import { composersAtom, draftAtom } from '../agents/composer/composer.store.ts';
import { getSession } from '../terminal/terminal.registry.ts';
import { useGoToPane } from '../workspace/go-to-pane.hook.ts';
import { activePaneAtom } from '../workspace/workspace.store.ts';
import { placeOf, soughtOf } from './prompts.model.ts';
import { saidAtom } from './prompts.store.ts';

/** How many of the lines that have its words are looked at. */
const LOOKED = 40;

/**
 * What can be done with something that was asked before.
 *
 * @returns the pane it would be written in, and what is done
 */
export const usePrompt = () => {
	const texts = useAppTexts().prompts;
	const panes = useAtomValue(toldPanesAtom);
	const current = useAtomValue(activePaneAtom);
	const composers = useAtomValue(composersAtom);
	const said = useAtomValue(saidAtom);
	const setDraft = useSetAtom(draftAtom);
	const goTo = useGoToPane();
	// the agent at hand; with none in the current pane, the first there is
	const pane = panes.find(({ id }) => id === current?.id) ?? panes.at(0);

	return {
		pane,
		/** Goes to where it was said in a terminal. */
		goToPlace: (paneId: string, text: string) => {
			const session = getSession(paneId);
			const sought = soughtOf(text);
			const place = session && placeOf(session.find(sought, LOOKED));

			goTo(paneId);
			if (place) session.reveal(sought, place);
			else toast(texts.notThere);
		},
		/** The open pane of the session it was said in, when there is one. */
		paneOf: (session: string) =>
			panes.find(({ id, agent }) =>
				said[agent?.id ?? id]?.some(
					(prompt) => prompt.session === session,
				),
			),
		/** Leaves it written for the agent, not sent. */
		reuse: (text: string) => {
			if (!pane) return void toast(texts.noAgent, { tone: 'warning' });

			goTo(pane.id);

			if (composers.has(pane.id))
				return setDraft({
					paneId: pane.id,
					change: (draft) => ({
						...draft,
						text: draft.text ? `${draft.text}\n${text}` : text,
					}),
				});

			getSession(pane.id)?.insert(text);
		},
	};
};
