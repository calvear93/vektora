import { atom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { ipc } from '../../ipc/ipc.ts';
import { type GitStatus, type PullHow } from './git.model.ts';
import { gitRunAtom, gitViewAtom } from './git.store.ts';

/** Whether the person knows that to sync also sends their commits. */
export const syncKnownAtom = atomWithStorage('vektora.git-sync-known', false);

export interface SyncRequest {
	/** Asks how to join both sides, when each has commits the other does not. */
	askHow: (status: GitStatus) => Promise<PullHow | undefined>;
	/** What to say once it is done. */
	done: string;
}

/**
 * Brings what the remote has and sends what it does not, one after the other. It stops
 * at the first thing that goes wrong, and never forces anything.
 *
 * The repository is the one that was on show when it was asked: the person may go to
 * another terminal while it lasts.
 */
export const gitSyncAtom = atom(
	null,
	async (get, set, { askHow, done }: SyncRequest) => {
		const root = get(gitViewAtom)?.status?.root;

		if (!root) return false;

		let status: GitStatus | null = null;
		const isRead = await set(gitRunAtom, {
			isRemote: true,
			run: async () => {
				await ipc().git.act(root, { kind: 'fetch' });
				status = await ipc().git.status(root);
			},
		});
		// written from inside what runs: the compiler does not see it
		const read = status as GitStatus | null;

		if (!isRead || !read) return false;

		const isApart = read.ahead > 0 && read.behind > 0;
		const how = isApart ? await askHow(read) : 'ff';

		if (!how) return false;

		return set(gitRunAtom, {
			done,
			isRemote: true,
			run: async () => {
				if (read.behind > 0)
					// it was brought already: the server is not asked twice
					await ipc().git.act(root, { how, kind: 'integrate' });
				if (read.ahead > 0) await ipc().git.push(root);
			},
		});
	},
);
