import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect } from 'react';
import { ipc } from '../../ipc/ipc.ts';
import { shownInBarsAtom } from '../../layout/layout.store.ts';
import {
	followedFolderAtom,
	gitDirAtom,
	gitViewAtom,
	refreshGitAtom,
} from './git.store.ts';

/** How often it is read when the repository tells its changes: only in case. */
const TOLD_INTERVAL = 30_000;

/** The same when it does not: while its changes are on show, and only its branch. */
const SHOWN_INTERVAL = 5000;
const BRANCH_INTERVAL = 10_000;

/** The least between two readings, for a repository that takes long to be read. */
const LEAST_GAP = 300;

/**
 * Keeps what is known of the repository of the current pane as it is: it is read when
 * the pane goes to another one, when the window comes back, and when the core tells
 * that something changed in it. One reading serves all that shows it.
 */
export const useGitFollow = () => {
	const dir = useAtomValue(gitDirAtom);
	const root = useAtomValue(gitViewAtom)?.status?.root;
	const { root: told } = useAtomValue(followedFolderAtom);
	const setFollowed = useSetAtom(followedFolderAtom);
	const refresh = useSetAtom(refreshGitAtom);
	const isShown = useAtomValue(shownInBarsAtom).includes('git');
	const interval = told
		? TOLD_INTERVAL
		: isShown
			? SHOWN_INTERVAL
			: BRANCH_INTERVAL;

	useEffect(() => {
		let isCurrent = true;

		void ipc()
			.git.watch(root ?? null)
			.catch(() => null)
			.then((followed) => {
				if (isCurrent)
					setFollowed(({ filesTurn }) => ({
						filesTurn,
						root: followed,
					}));
			});

		return () => {
			isCurrent = false;
		};
	}, [root, setFollowed]);

	useEffect(() => {
		let isCurrent = true;
		let isReading = false;
		let isAsked = false;
		// what changes while it is read is read after, and not at once: a repository
		// that takes a second is not read all the time while an agent writes
		const read = async () => {
			if (document.visibilityState !== 'visible') return;
			if (isReading) {
				isAsked = true;

				return;
			}

			isReading = true;

			const from = performance.now();

			await refresh();
			await new Promise((done) => {
				setTimeout(done, Math.max(LEAST_GAP, performance.now() - from));
			});
			isReading = false;

			if (isAsked && isCurrent) {
				isAsked = false;
				void read();
			}
		};
		const timer = setInterval(() => void read(), interval);
		const look = () => void read();
		const stop = ipc().git.onChanged((change) => {
			if (!isCurrent || change.root !== told) return;
			if (change.files)
				setFollowed((followed) => ({
					...followed,
					filesTurn: followed.filesTurn + 1,
				}));

			void read();
		});

		void read();
		globalThis.addEventListener('focus', look);
		document.addEventListener('visibilitychange', look);

		return () => {
			isCurrent = false;
			clearInterval(timer);
			globalThis.removeEventListener('focus', look);
			document.removeEventListener('visibilitychange', look);
			void stop.then((end) => end());
		};
	}, [dir, interval, refresh, setFollowed, told]);
};
