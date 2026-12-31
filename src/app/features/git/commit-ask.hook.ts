import { toast } from '#libs/ui-core';
import { useAtomValue, useSetAtom, useStore } from 'jotai';
import { useEffect } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ipc } from '../../ipc/ipc.ts';
import { configAtom } from '../../store/config.store.ts';
import { activePaneAtom } from '../workspace/workspace.store.ts';
import { ASK_TIMEOUT, handedMessage } from './commit-style.model.ts';
import {
	commitAskAtom,
	gitMessageAtom,
	lastAgentPanesAtom,
} from './git.store.ts';

/** How many of the agents last looked at are remembered. */
const REMEMBERED = 12;

/**
 * Takes the commit messages agents hand over: the one that was asked for fills the
 * box of the git panel, and any other is passed over. Also keeps which agents were
 * last looked at, to know which one to ask.
 */
export const useCommitMessages = () => {
	const store = useStore();
	const texts = useAppTexts().git;
	const active = useAtomValue(activePaneAtom);
	const asked = useAtomValue(commitAskAtom);
	const setAsked = useSetAtom(commitAskAtom);
	const setLast = useSetAtom(lastAgentPanesAtom);
	const activeAgentPane = active?.agent ? active.id : undefined;

	useEffect(() => {
		if (activeAgentPane)
			setLast((last) =>
				[
					activeAgentPane,
					...last.filter((paneId) => paneId !== activeAgentPane),
				].slice(0, REMEMBERED),
			);
	}, [activeAgentPane, setLast]);

	useEffect(() => {
		const controller = new AbortController();

		void (async () => {
			const stop = await ipc().onAgentCommitMessage(({ id, text }) => {
				// a message nobody asked for is not put in the box
				if (store.get(commitAskAtom)?.agentId !== id) return;

				store.set(
					gitMessageAtom,
					handedMessage(
						text,
						store.get(configAtom)?.git.commitStyle ?? 'gitmoji',
					),
				);
				store.set(commitAskAtom, null);
			});

			if (controller.signal.aborted) stop();
			else controller.signal.addEventListener('abort', stop);
		})();

		return () => controller.abort();
	}, [store]);

	// an agent that does not answer is not waited for without end
	useEffect(() => {
		if (!asked) return;

		const timer = setTimeout(() => {
			setAsked(null);
			toast(texts.askTimeout(asked.title), { tone: 'warning' });
		}, ASK_TIMEOUT);

		return () => clearTimeout(timer);
	}, [asked, setAsked, texts]);
};
