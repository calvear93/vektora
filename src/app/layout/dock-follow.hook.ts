import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useEffectEvent } from 'react';
import {
	sessionReadyAtom,
	workspaceAtom,
} from '../features/workspace/workspace.store.ts';
import { showItemAtom, shownTabsAtom } from './layout.store.ts';

/**
 * Has the bar of a tab show it when the keyboard goes to it, however it does: the
 * search, a notice, a shortcut.
 */
export const useDockFollow = () => {
	const { activeTabId, tabs } = useAtomValue(workspaceAtom);
	const shown = useAtomValue(shownTabsAtom);
	const isReady = useAtomValue(sessionReadyAtom);
	const show = useSetAtom(showItemAtom);
	const follow = useEffectEvent((tabId: string) => {
		const tab = tabs.find(({ id }) => id === tabId);

		if (tab?.dock && !shown.includes(tabId)) show(tabId);
	});

	useEffect(() => {
		if (isReady && activeTabId) follow(activeTabId);
	}, [activeTabId, isReady]);
};
