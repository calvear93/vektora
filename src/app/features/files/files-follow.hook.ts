import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useState } from 'react';
import { ipc } from '../../ipc/ipc.ts';
import { shownInBarsAtom } from '../../layout/layout.store.ts';
import { followedFolderAtom } from '../git/git.store.ts';
import { holds } from './files-place.model.ts';
import {
	filesDirAtom,
	filesViewAtom,
	fromRepositoryAtom,
	keepDirAtom,
	pinnedRootAtom,
	refreshFilesAtom,
} from './files.store.ts';

/** How often the tree is read again while it is on show, in milliseconds. */
const REFRESH_INTERVAL = 5000;

/** The same when its folder tells its changes: only in case. */
const TOLD_INTERVAL = 30_000;

/**
 * Keeps the tree of files as its folder is, while it is on show: it is read when the tab
 * goes to another folder, when the window comes back, and when the core tells that
 * something changed in it, whether or not it is in a repository.
 *
 * @returns whether the tree is on show
 */
export const useFilesFollow = () => {
	const dir = useAtomValue(filesDirAtom);
	const pinned = useAtomValue(pinnedRootAtom);
	const fromRepository = useAtomValue(fromRepositoryAtom);
	const root = useAtomValue(filesViewAtom)?.root;
	const refresh = useSetAtom(refreshFilesAtom);
	const keepDir = useSetAtom(keepDirAtom);
	const { filesTurn, root: repository } = useAtomValue(followedFolderAtom);
	const isShown = useAtomValue(shownInBarsAtom).includes('files');
	const [followed, setFollowed] = useState<string | null>(null);
	// the repository of the tab tells the changes of all that is in it
	const isInRepository =
		root !== undefined && repository !== null && holds(repository, root);
	const watched = isShown && root && !isInRepository ? root : null;
	const isTold = isInRepository || (watched !== null && followed === watched);

	useEffect(() => {
		if (dir) keepDir(dir);
	}, [dir, keepDir]);

	useEffect(() => {
		let isCurrent = true;

		void ipc()
			.files.watch(watched)
			.catch(() => null)
			.then((told) => {
				if (isCurrent) setFollowed(told);
			});

		const listening = ipc().files.onChanged((change) => {
			if (
				isCurrent &&
				change.root === watched &&
				document.visibilityState === 'visible'
			)
				void refresh();
		});

		return () => {
			isCurrent = false;
			void listening.then((stop) => stop());
		};
	}, [refresh, watched]);

	useEffect(() => {
		if (!isShown) return;

		const read = () => {
			if (document.visibilityState === 'visible') void refresh();
		};
		const timer = setInterval(
			read,
			isTold ? TOLD_INTERVAL : REFRESH_INTERVAL,
		);

		read();
		globalThis.addEventListener('focus', read);

		return () => {
			clearInterval(timer);
			globalThis.removeEventListener('focus', read);
		};
	}, [dir, fromRepository, isShown, isTold, pinned, refresh]);

	// what the repository tells that changed
	useEffect(() => {
		if (
			isShown &&
			isInRepository &&
			filesTurn > 0 &&
			document.visibilityState === 'visible'
		)
			void refresh();
	}, [filesTurn, isInRepository, isShown, refresh]);

	return isShown;
};
