import { tidyPath } from '../files/files.model.ts';

/** The fewest letters the words that seal the secrets have, as the core has it. */
export const SHORTEST_WORDS = 12;

/**
 * How the folder of the settings stands with git: it is no repository, it is one of its
 * own, or it is a folder inside another one (whose changes are not only its own).
 */
export type VaultRepository = 'elsewhere' | 'none' | 'own';

/**
 * How a folder stands with git.
 *
 * @param folder - the folder
 * @param root - the top of the repository it is in; nothing when it is in none
 *
 * @returns how it stands
 */
export const repositoryOf = (
	folder: string,
	root: string | null | undefined,
): VaultRepository => {
	if (!root) return 'none';

	// a drive and a folder are the same whatever their letters, where it matters
	const same = (path: string) => tidyPath(path.trim()).toLowerCase();

	return same(root) === same(folder) ? 'own' : 'elsewhere';
};

/**
 * What is wrong with the words that would seal the secrets.
 *
 * @param words - the words
 * @param again - the same, written again
 *
 * @returns `short`, `different`, or nothing when they will do
 */
export const wordsProblem = (words: string, again: string) => {
	if ([...words].length < SHORTEST_WORDS) return 'short' as const;

	return words === again ? undefined : ('different' as const);
};
