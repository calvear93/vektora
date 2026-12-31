import { useAtomValue } from 'jotai';
import { configOf } from '../../store/config.store.ts';
import { isSensitive } from './sensitive.model.ts';

const gitAtom = configOf('git');

/**
 * Which branches the person wants to be told about, as the settings say.
 *
 * @returns whether a branch is one of them
 */
export const useSensitive = () => {
	const patterns = useAtomValue(gitAtom)?.git.sensitiveBranches ?? [];

	return (branch: string | null | undefined) => isSensitive(branch, patterns);
};

/**
 * How the state of a branch is drawn: with its words, or in as little room as it takes.
 *
 * @returns whether it is the small one
 */
export const useCompactGit = () =>
	useAtomValue(gitAtom)?.git.look === 'compact';
