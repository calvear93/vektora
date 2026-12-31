import { toast } from '#libs/ui-core';
import { useSetAtom, useStore } from 'jotai';
import { useEffect } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type Ask } from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { agentStateAtom } from '../../agents/agents.store.ts';
import {
	activePaneAtom,
	focusPaneAtom,
	workspaceAtom,
} from '../../workspace/workspace.store.ts';
import { isProposal, proposalPaneOf } from '../editor/editor.model.ts';
import { askLine } from './ask.model.ts';
import { allAsksAtom, askedFocusAtom, asksAtom } from './asks.store.ts';

/**
 * Goes to the card of what Claude asks, and gives it the keyboard.
 *
 * @returns what goes to one
 */
export const useGoToAsk = () => {
	const focusPane = useSetAtom(focusPaneAtom);
	const setFocused = useSetAtom(askedFocusAtom);

	return (ask: Ask) => {
		focusPane(isProposal(ask) ? proposalPaneOf(ask.paneId) : ask.paneId);
		setFocused(ask.id);
	};
};

/**
 * Goes to what waits for an answer: the one of the terminal the person is in, or the
 * next one; asked again from its card, the one after it.
 *
 * @returns what goes to the next one
 */
export const useNextAsk = () => {
	const texts = useAppTexts().asks;
	const store = useStore();
	const goToAsk = useGoToAsk();

	return () => {
		// one for each terminal: its card shows the oldest
		const asks = store
			.get(asksAtom)
			.filter(
				({ paneId }, place, all) =>
					all.findIndex((ask) => ask.paneId === paneId) === place,
			);
		const current = store
			.get(activePaneAtom)
			?.id.replace(proposalPaneOf(''), '');
		const here = asks.findIndex(({ paneId }) => paneId === current);
		const isOnIt = Boolean(
			document.activeElement?.closest('[data-ask], [data-proposal]'),
		);
		const next =
			asks[here === -1 ? 0 : isOnIt ? (here + 1) % asks.length : here];

		if (next) goToAsk(next);
		else toast(texts.none);
	};
};

/**
 * Follows what Claude asks in the terminals of the app, and marks as waiting the ones
 * that do: they blink and tell the person as an agent that waits does.
 */
export const useAsks = () => {
	const store = useStore();

	useEffect(() => {
		let isOver = false;
		const read = async () => {
			const asks = await ipc()
				.asks.list()
				.catch((): Ask[] => []);

			if (isOver) return;

			const known = new Set(store.get(allAsksAtom).map(({ id }) => id));

			store.set(allAsksAtom, asks);

			const panes = store
				.get(workspaceAtom)
				.tabs.flatMap((tab) => tab.panes);

			for (const ask of asks) {
				const pane = panes.find(({ id }) => id === ask.paneId);

				if (pane && !known.has(ask.id))
					store.set(agentStateAtom, {
						id: pane.agent?.id ?? pane.id,
						detail: askLine(ask),
						state: 'waiting',
					});
			}
		};
		const listening = ipc().asks.onChanged(() => void read());

		void read();

		return () => {
			isOver = true;
			void listening.then((stop) => stop());
		};
	}, [store]);
};
