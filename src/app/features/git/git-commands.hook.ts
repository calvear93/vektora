import { useAtomValue } from 'jotai';
import { useGitActions } from './git-actions.hook.ts';
import { gitBusyAtom, gitViewAtom } from './git.store.ts';

/** What can be asked of the remote; what is not there cannot be done now. */
export interface GitCommands {
	fetch: () => void;
	fetchAll: () => void;
	pull?: () => void;
	push?: () => void;
	sync?: () => void;
}

/**
 * What a person asks of the remote of the repository the current terminal is in, from
 * wherever they are.
 *
 * @returns the commands; nothing when the terminal is in no repository, or git is at
 * something
 */
export const useGitCommands = (): GitCommands | undefined => {
	const status = useAtomValue(gitViewAtom)?.status;
	const isBusy = useAtomValue(gitBusyAtom);
	const actions = useGitActions();

	if (!status || isBusy) return undefined;

	return {
		fetch: () => void actions.fetch(),
		fetchAll: () => void actions.fetchAll(),
		...(status.upstream !== null && { pull: () => void actions.pull() }),
		...(!status.detached && {
			push: () => void actions.push(),
			sync: () => void actions.syncBoth(),
		}),
	};
};
