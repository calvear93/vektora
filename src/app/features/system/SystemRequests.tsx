import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useEffectEvent } from 'react';
import { type FileDrop } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { useFileDrop } from '../drop/drop.hook.ts';
import { useFieldPaste } from '../drop/field-files.ts';
import { DropMark } from '../drop/DropMark.tsx';
import { recentHarnessesAtom } from '../home/recents.store.ts';
import { useGoToPane } from '../workspace/go-to-pane.hook.ts';
import {
	sessionReadyAtom,
	workspaceAtom,
} from '../workspace/workspace.store.ts';
import { takeRequestsAtom } from './system.store.ts';

/**
 * What reaches the window from the system: a folder or files dropped on it from the
 * file manager, a folder the app was started with, and what the menu of the tray
 * asks. While something is held over the window it shows where it would go.
 *
 * @returns what lights up, while something is held over the window
 */
export const SystemRequests = () => {
	const isReady = useAtomValue(sessionReadyAtom);
	const recent = useAtomValue(recentHarnessesAtom);
	const takeRequests = useSetAtom(takeRequestsAtom);
	const drop = useFileDrop();

	useFieldPaste();
	const { tabs } = useAtomValue(workspaceAtom);
	const goToPane = useGoToPane();

	const showPane = useEffectEvent((paneId: string) => {
		if (!tabs.some(({ panes }) => panes.some(({ id }) => id === paneId)))
			return;

		void ipc().window.show();
		goToPane(paneId);
	});

	// once the tabs of the last run are back: what is asked opens beside them
	useEffect(() => {
		if (!isReady) return;

		void takeRequests();

		const listening = ipc().requests.onAsked(() => void takeRequests());

		return () => void listening.then((stop) => stop());
	}, [isReady, takeRequests]);

	// a click on a notice of the system: the window that has the pane comes forward
	useEffect(() => {
		const listening = ipc().onShowPane((paneId) => showPane(paneId));

		return () => void listening.then((stop) => stop());
	}, []);

	// the menu of the tray offers the agents started last
	useEffect(() => {
		void ipc()
			.recentAgentsSet(recent)
			.catch(() => undefined);
	}, [recent]);

	const take = useEffectEvent((held: FileDrop) => {
		if (held.type === 'leave') drop.leave();
		else if (held.type === 'over')
			drop.hold({ count: held.count ?? 1, x: held.x, y: held.y });
		else drop.drop(held.paths, { x: held.x, y: held.y });
	});

	useEffect(() => {
		const listening = ipc().window.onFileDrop((held) => take(held));

		return () => void listening.then((stop) => stop());
	}, []);

	return <DropMark />;
};
