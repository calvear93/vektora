import { leavingPages } from '../browser/browser.store.ts';
import { errorWords } from '../../ipc/error-words.ts';
import { endNotebookOf } from '../viewers/notebook/kernel.registry.ts';
import { toast } from '#libs/ui-core';
import { atom } from 'jotai';
import { flushSync } from 'react-dom';
import { type TabHover } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { appTexts } from '../../i18n/texts.hook.ts';
import { incomingAt } from './tabs/incoming-tab.ts';
import { incomingTabAtom, shownWorkspaceAtom } from './tabs/tab-drag.store.ts';
import {
	agentActivityAtom,
	agentDetailAtom,
	agentPanelsAtom,
} from '../agents/agents.store.ts';
import { adoptSession, releaseSession } from '../terminal/terminal.registry.ts';
import { type ApiFiles, apiFilesAtom } from '../api/client/api-files.store.ts';
import {
	documentsAtom,
	type DocumentState,
} from '../viewers/documents.store.ts';
import {
	closePane,
	closeTab,
	exportTab,
	importTab,
	placeTab,
	readTransfer,
	type TabTransfer,
} from './tabs.model.ts';
import {
	openFirstTerminalAtom,
	sessionReadyAtom,
	workspaceAtom,
} from './workspace.store.ts';

/**
 * A tab on its way to another window: the tab, and what each of its panes carries
 * that is not in it. A terminal goes with its process, still running, and its screen.
 */
interface Handoff {
	tab: TabTransfer;
	/** What is known of its agents, by the agent. */
	agents: Record<
		string,
		{ activity?: unknown; detail?: string; panel?: unknown }
	>;
	/** What each pane carries, by its place in the tab. */
	panes: Array<{
		/** The files of the client, with what was not saved of them. */
		apiFiles?: ApiFiles;
		document?: DocumentState;
		terminal?: { linesUp?: number; ptyId?: number; snapshot: string };
	}>;
}

const reason = errorWords;

/** The other windows of the app, by their names. */
export const otherWindowsAtom = atom<string[]>([]);

/** Reads which windows are open. */
export const refreshWindowsAtom = atom(null, async (_get, set) => {
	const labels = await ipc()
		.window.list()
		.catch(() => []);

	set(
		otherWindowsAtom,
		labels.filter((label) => label !== ipc().window.label),
	);
});

/** Whether a tab dragged out of another window is over this one. */
export const isDropTargetAtom = atom((get) => get(incomingTabAtom) !== null);

/** Shows the tab another window carries over this one, where it would go. */
export const hoverTabAtom = atom(null, (get, set, hover: TabHover) => {
	const last = get(incomingTabAtom);
	const next =
		hover.target === ipc().window.label
			? incomingAt(hover, get(shownWorkspaceAtom), last)
			: null;

	if (last !== next)
		// drawn at once: the next place is read from the bar as it is on the page
		flushSync(() => set(incomingTabAtom, next));
});

/** Takes a tab another window handed over: it opens here as it was there. */
export const adoptTabAtom = atom(null, (get, set, value: unknown) => {
	const handoff = value as Partial<Handoff> | null;
	const transfer = readTransfer(handoff?.tab);

	if (!handoff || !transfer) return false;

	const { panes, workspace } = importTab(get(workspaceAtom), transfer, () =>
		crypto.randomUUID(),
	);
	const documents = { ...get(documentsAtom) };

	for (const [index, pane] of panes.entries()) {
		const carried = handoff.panes?.[index];

		// its process goes on: the terminal of the pane takes it when it starts
		if (carried?.terminal?.ptyId !== undefined)
			adoptSession(pane.id, {
				linesUp: carried.terminal.linesUp,
				ptyId: carried.terminal.ptyId,
				snapshot: carried.terminal.snapshot,
			});
		if (carried?.document && pane.document)
			documents[pane.id] = carried.document;
		// what this window has of a file is not written over
		if (carried?.apiFiles)
			set(apiFilesAtom, (files) => ({
				...carried.apiFiles,
				...files,
			}));
	}

	for (const [id, known] of Object.entries(handoff.agents ?? {})) {
		if (known.activity)
			set(agentActivityAtom, (all) => ({
				...all,
				[id]: known.activity as (typeof all)[string],
			}));
		if (known.detail)
			set(agentDetailAtom, (all) => ({ ...all, [id]: known.detail }));
		if (known.panel)
			set(agentPanelsAtom, (all) => ({
				...all,
				[id]: known.panel as (typeof all)[string],
			}));
	}

	const place = get(incomingTabAtom)?.place;
	const [first] = panes;

	set(documentsAtom, documents);
	// where it was shown while it was over this window
	set(incomingTabAtom, null);
	set(
		workspaceAtom,
		place && first ? placeTab(workspace, first.id, place) : workspace,
	);

	return true;
});

/**
 * Moves a tab to another window: one that is open, or a new one where the pointer is.
 * Its terminals are not ended: they go on in the other window, with their screens.
 */
export const moveTabToWindowAtom = atom(
	null,
	async (get, set, { tabId, target }: { tabId: string; target?: string }) => {
		const transfer = exportTab(get(workspaceAtom), tabId);

		if (!transfer) return;

		// the rows of a query are of this window: what was changed in them would be lost
		if (
			transfer.panes.some(
				({ isDirty, kind }) => kind === 'query' && isDirty,
			)
		) {
			toast(appTexts().data.rowEdit.cannotMove, { tone: 'warning' });

			return;
		}

		const handoff: Handoff = { agents: {}, panes: [], tab: transfer };

		for (const pane of transfer.panes) {
			if (pane.kind === 'browser') leavingPages.add(pane.id);

			const terminal =
				pane.kind === 'browser' ||
				pane.kind === 'document' ||
				pane.kind === 'http' ||
				pane.kind === 'query' ||
				pane.kind === 'regex'
					? undefined
					: await releaseSession(pane.id);

			handoff.panes.push({
				document: get(documentsAtom)[pane.id],
				apiFiles:
					pane.api &&
					Object.fromEntries(
						pane.api.tabs.flatMap(({ path }) => {
							const file = get(apiFilesAtom)[path];

							return file ? [[path, file]] : [];
						}),
					),
				terminal,
			});

			// a kernel is kept by its pane, which is another one over there: it would
			// run on with nobody to reach it. The notebook goes with what it printed,
			// and starts one again when a cell is run
			endNotebookOf(pane);

			if (pane.agent)
				handoff.agents[pane.agent.id] = {
					activity: get(agentActivityAtom)[pane.agent.id],
					detail: get(agentDetailAtom)[pane.agent.id],
					panel: get(agentPanelsAtom)[pane.agent.id],
				};
		}

		// the tab leaves without its processes being ended: they are on their way. What
		// Claude proposes stays, in what is left of the tab, until it is answered here
		const stays = get(workspaceAtom)
			.tabs.find(({ id }) => id === tabId)
			?.panes.some(({ kind }) => kind === 'proposal');

		set(
			workspaceAtom,
			stays
				? transfer.panes.reduce(
						(workspace, { id }) => closePane(workspace, id),
						get(workspaceAtom),
					)
				: closeTab(get(workspaceAtom), tabId),
		);

		try {
			if (target) await ipc().tabSend(handoff, target);
			else await ipc().tabDetach(handoff);
		} catch (error) {
			// nowhere to go: it comes back as it left
			set(adoptTabAtom, handoff);
			toast(reason(error), { tone: 'danger' });
		}
	},
);

/**
 * What a window opens on: the tab it was opened for, the session it had in the last
 * run, or a terminal.
 */
export const startWindowAtom = atom(null, async (get, set) => {
	if (get(sessionReadyAtom)) return;

	const claim = await ipc()
		.window.claim()
		.catch(() => null);

	if (claim?.kind === 'tab' && set(adoptTabAtom, claim.tab))
		return set(sessionReadyAtom, true);

	await set(
		openFirstTerminalAtom,
		claim?.kind === 'session' ? { session: claim.session } : undefined,
	);
});
