import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useMemo } from 'react';
import { followedFolderAtom, gitTurnAtom, gitViewAtom } from '../git.store.ts';
import { countsByFile } from './review.model.ts';
import { gitCountsAtom, loadCountsAtom } from './review.store.ts';

/** How long after a change its lines are counted: a tool writes many files in a row. */
const SETTLE = 600;

/**
 * The lines each changed file of the repository on show gained and lost, counted while
 * something shows them.
 *
 * @returns the counts, by what tells a file from the others
 */
export const useGitCounts = () => {
	const status = useAtomValue(gitViewAtom)?.status;
	const turn = useAtomValue(gitTurnAtom);
	const { filesTurn } = useAtomValue(followedFolderAtom);
	const load = useSetAtom(loadCountsAtom);
	const view = useAtomValue(gitCountsAtom);

	useEffect(() => {
		const settling = setTimeout(() => void load(), view ? SETTLE : 0);

		return () => clearTimeout(settling);
		// the first ones are shown at once; what they say does not ask for them again
	}, [filesTurn, load, status, turn]);

	return useMemo(
		() =>
			countsByFile(view && view.root === status?.root ? view.counts : []),
		[status?.root, view],
	);
};
