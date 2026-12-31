import { ipc } from '../../ipc/ipc.ts';
import { type CommitSummary } from './git.model.ts';

/** How many are kept: past it, the one asked for longest ago is forgotten. */
const KEPT = 200;

const kept = new Map<string, Promise<CommitSummary>>();

/**
 * All a commit says of itself. A commit never changes, so it is read once; the branches and
 * tags that point at it do, and are taken from the list it is in when there is one.
 *
 * @param dir - the folder of the repository
 * @param hash - the commit
 *
 * @returns what it says
 */
export const commitSummary = (dir: string, hash: string) => {
	const name = `${dir}\n${hash}`;
	const known = kept.get(name);
	const asked =
		known ??
		ipc()
			.git.commitSummary(dir, hash)
			.catch((error: unknown) => {
				// it may be there the next time: a repository that was busy
				kept.delete(name);

				throw error;
			});

	kept.delete(name);
	kept.set(name, asked);

	for (const oldest of kept.keys()) {
		if (kept.size <= KEPT) break;

		kept.delete(oldest);
	}

	return asked;
};

/** Forgets them all: for a test. */
export const forgetSummaries = () => kept.clear();
