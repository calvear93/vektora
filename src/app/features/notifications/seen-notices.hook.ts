import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect } from 'react';
import { shownTabsAtom } from '../../layout/layout.store.ts';
import { ipc } from '../../ipc/ipc.ts';
import { runsOpenAtom } from '../tasks/tasks.store.ts';
import { sessionReadyAtom } from '../workspace/workspace.store.ts';
import {
	pendingNoticesAtom,
	seeNoticesAtom,
	settleNoticesAtom,
} from './notifications.store.ts';

/** How long the other windows are given to bring their tabs back. */
const SETTLE_AFTER = 5000;

/**
 * Leaves a notice seen once what it is about is looked at, however the person got
 * there: a click, a shortcut, the search, the notice of the system. Its tab has to be
 * on show in a window with the focus; a run of a task, among the runs on show.
 */
export const useSeenNotices = () => {
	const shown = useAtomValue(shownTabsAtom);
	const areRunsOpen = useAtomValue(runsOpenAtom);
	const pending = useAtomValue(pendingNoticesAtom);
	const isReady = useAtomValue(sessionReadyAtom);
	const see = useSetAtom(seeNoticesAtom);
	const settle = useSetAtom(settleNoticesAtom);

	useEffect(() => {
		const look = () => {
			if (!document.hasFocus()) return;

			see(
				({ runId, tabId }) =>
					(tabId !== undefined && shown.includes(tabId)) ||
					(runId !== undefined && areRunsOpen),
			);
		};

		look();
		globalThis.addEventListener('focus', look);

		return () => globalThis.removeEventListener('focus', look);
	}, [areRunsOpen, pending, see, shown]);

	// what waits for a tab that is no more is history; the main window sees to it
	useEffect(() => {
		if (!isReady || ipc().window.label !== 'main') return;

		const timer = setTimeout(
			() => settle(performance.timeOrigin),
			SETTLE_AFTER,
		);

		return () => clearTimeout(timer);
	}, [isReady, settle]);
};
