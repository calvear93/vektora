import { useAtomValue, useSetAtom, useStore } from 'jotai';
import { useEffect, useRef } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { configOf } from '../../../store/config.store.ts';
import { localFolder } from '../../terminal/cwd.model.ts';
import {
	EDITOR_CURSOR,
	type EditorCursor,
} from '../../viewers/cursor.event.ts';
import { isDraft } from '../../workspace/tabs.model.ts';
import {
	activePaneAtom,
	closePaneAtom,
	focusPaneAtom,
	workspaceAtom,
} from '../../workspace/workspace.store.ts';
import { answerAskAtom } from '../asks/asks.store.ts';
import { windowAsksAtom } from '../asks/asks.store.ts';
import { proposalPaneOf, type SeenDocument, twinOf } from './editor.model.ts';
import {
	editorPanesAtom,
	openProposalAtom,
	proposalPanesAtom,
	proposalsAtom,
	seenDocumentAtom,
	toldEditorsAtom,
	unsharedAtom,
} from './editor.store.ts';

/** How long a selection rests before it is told: it changes with each move. */
const RESTS = 200;

/** Follows the file the person looks at, and what they select in it. */
const useSeenDocument = (isOn: boolean) => {
	const active = useAtomValue(activePaneAtom);
	const { tabs } = useAtomValue(workspaceAtom);
	const setSeen = useSetAtom(seenDocumentAtom);
	const last = useRef<string>(undefined);
	const path = active?.document?.path;

	useEffect(() => {
		if (!isOn || !path || isDraft(path)) return;

		last.current = path;
		setSeen((seen) =>
			seen?.path === path
				? seen
				: { end: [0, 0], path, start: [0, 0], text: '' },
		);
	}, [isOn, path, setSeen]);

	useEffect(() => {
		if (!isOn) return setSeen(null);

		const listener = (({ detail }: CustomEvent<EditorCursor>) => {
			// only the file they are at: one that is shown to them is not chosen
			if (detail.path !== last.current) return;

			const { selection } = detail;
			const seen: SeenDocument = {
				end: selection?.end ?? [detail.line - 1, detail.column - 1],
				path: detail.path,
				start: selection?.start ?? [detail.line - 1, detail.column - 1],
				text: selection?.text() ?? '',
			};

			setSeen(seen);
		}) as EventListener;

		globalThis.addEventListener(EDITOR_CURSOR, listener);

		return () => globalThis.removeEventListener(EDITOR_CURSOR, listener);
	}, [isOn, setSeen]);

	// one that was closed is not looked at any more
	useEffect(() => {
		const isOpen = tabs.some(({ panes }) =>
			panes.some(({ document }) => document?.path === last.current),
		);

		if (isOpen || !last.current) return;

		last.current = undefined;
		setSeen(null);
	}, [setSeen, tabs]);
};

/** Tells the Claudes that are connected what the person looks at. */
const useSharing = () => {
	const seen = useAtomValue(seenDocumentAtom);
	const connected = useAtomValue(editorPanesAtom);
	const unshared = useAtomValue(unsharedAtom);
	const { tabs } = useAtomValue(workspaceAtom);
	const setTold = useSetAtom(toldEditorsAtom);
	const readers = JSON.stringify(
		tabs
			.flatMap(({ panes }) => panes)
			.flatMap(({ id, cwd, launch }) => {
				const folder = localFolder(cwd ?? launch.cwd);

				return connected.has(id) && folder
					? [{ folder, paneId: id }]
					: [];
			}),
	);

	useEffect(() => {
		const all = JSON.parse(readers) as Array<{
			folder: string;
			paneId: string;
		}>;

		if (all.length === 0) return;

		let isCurrent = true;
		const timer = setTimeout(async () => {
			const isShared = ({ paneId }: { paneId: string }) =>
				!unshared.has(paneId);
			const [told] = await Promise.all([
				ipc().editor.seen(all.filter(isShared), seen),
				ipc().editor.seen(
					all.filter((reader) => !isShared(reader)),
					null,
				),
			]);

			if (isCurrent) setTold(new Set(told));
		}, RESTS);

		return () => {
			isCurrent = false;
			clearTimeout(timer);
		};
	}, [readers, seen, setTold, unshared]);
};

/** Opens the edits that wait beside their terminal, and closes them once answered. */
const useProposals = () => {
	const store = useStore();
	const proposals = useAtomValue(proposalsAtom);
	const open = useAtomValue(proposalPanesAtom);
	const title = useAppTexts().tabCard.kinds.proposal;
	/** The edits that were on show already. */
	const shown = useRef(new Set<string>());

	useEffect(() => {
		for (const [paneId, ask] of proposals) {
			const id = proposalPaneOf(paneId);

			if (open.includes(id)) continue;
			// the person closed it: its card is still there, or Claude asks in its terminal
			if (shown.current.has(ask.id)) {
				if (twinOf(store.get(windowAsksAtom), ask)) continue;

				void store.set(answerAskAtom, {
					answer: { kind: 'release' },
					id: ask.id,
				});
				continue;
			}

			store.set(openProposalAtom, { paneId, title });
		}

		const waiting = new Set([...proposals.keys()].map(proposalPaneOf));

		for (const id of open) {
			if (waiting.has(id)) continue;

			const paneId = id.slice(proposalPaneOf('').length);
			const hadKeyboard = store.get(activePaneAtom)?.id === id;

			store.set(closePaneAtom, id, true);
			if (hadKeyboard) store.set(focusPaneAtom, paneId);
		}

		const now = store.get(proposalPanesAtom);

		for (const [paneId, { id }] of proposals)
			if (now.includes(proposalPaneOf(paneId))) shown.current.add(id);
	}, [open, proposals, store, title]);
};

/**
 * Makes the app the editor of the Claudes that connect to it: they are told the file the
 * person looks at, and their edits are looked at here before they are made.
 */
export const useClaudeEditor = () => {
	const integration = useAtomValue(configOf('agents'))?.agents.integration;
	const setConnected = useSetAtom(editorPanesAtom);
	const isOn = Boolean(integration?.enabled && integration.editor);

	useSeenDocument(isOn);
	useSharing();
	useProposals();

	useEffect(() => {
		if (!isOn) return setConnected(new Set());

		let isOver = false;
		const take = (panes: string[]) => {
			if (!isOver) setConnected(new Set(panes));
		};
		const listening = ipc().editor.onChanged(take);

		void ipc()
			.editor.connected()
			.then(take)
			.catch(() => undefined);

		return () => {
			isOver = true;
			void listening.then((stop) => stop());
		};
	}, [isOn, setConnected]);
};
