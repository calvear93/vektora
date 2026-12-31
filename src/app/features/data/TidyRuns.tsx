import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect } from 'react';
import { queryPanesAtom, tidyRunsAtom } from './data.store.ts';

/**
 * Lets go of the results of the editors that are closed, wherever they are closed from.
 * It draws nothing.
 *
 * @returns nothing
 */
export const TidyRuns = () => {
	const open = useAtomValue(queryPanesAtom);
	const tidy = useSetAtom(tidyRunsAtom);

	useEffect(() => tidy(), [open, tidy]);

	return null;
};
