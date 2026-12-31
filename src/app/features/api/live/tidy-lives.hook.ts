import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect } from 'react';
import { clientTabsAtom, tidyLivesAtom } from './live.store.ts';

/** Closes the connections of the tabs that are closed, wherever they are closed from. */
export const useTidyLives = () => {
	const tabs = useAtomValue(clientTabsAtom);
	const tidy = useSetAtom(tidyLivesAtom);

	useEffect(() => tidy(), [tabs, tidy]);
};
