import { useAtomValue, useSetAtom } from 'jotai';
import { useState } from 'react';
import { type Harness } from '../../ipc/ipc.model.ts';
import { configAtom } from '../../store/config.store.ts';
import {
	claudePanesAtom,
	harnessesAtom,
	styleHarnessAtom,
} from '../agents/agents.store.ts';
import { readShortcuts } from '../agents/bar/shortcuts.model.ts';
import { changeAccessOfAtom } from '../claude/claude.store.ts';
import { keyOfFolder } from '../workspace/folder-start.model.ts';
import { ownLook } from '../workspace/folder-look.model.ts';
import { type Tab } from '../workspace/tabs.model.ts';
import {
	dressTabAtom,
	keepFolderLookAtom,
	styleTabAtom,
	workspaceAtom,
} from '../workspace/workspace.store.ts';
import {
	changedValues,
	HARNESS_VALUES,
	keptValues,
	LOOK_VALUES,
	lookOfValues,
	only,
	paneOf,
	placeOf,
	SESSION_VALUES,
	START_VALUES,
	tabValues,
	type TabValue,
	type TabValues,
} from './tab-config.model.ts';
import {
	keepStartAtom,
	keepsTabAtom,
	pickSessionAtom,
	queueSessionAtom,
	sessionPicksAtom,
	type TabConfigTarget,
} from './tab-config.store.ts';

/** What the window of a tab is about. */
export interface TabSubject {
	path: string;
	harness?: Harness;
	/** The session that is open in it, when there is one to tell things to. */
	sessionId?: string;
	tab?: Tab;
}

/**
 * What the window was opened for: the folder, its harness, and the tab.
 *
 * @param target - what was asked
 *
 * @returns what it is about; nothing for a tab that is gone, or with no folder
 */
export const useTabSubject = (
	target: TabConfigTarget | null,
): TabSubject | undefined => {
	const harnesses = useAtomValue(harnessesAtom);
	const { tabs } = useAtomValue(workspaceAtom);
	const claudes = useAtomValue(claudePanesAtom);
	const tab = tabs.find(({ id }) => id === target?.tabId);

	if (!tab) {
		const harness = harnesses?.find(({ id }) => id === target?.harnessId);

		return harness && { harness, path: harness.path };
	}

	const pane = paneOf(tab, target?.paneId);
	const place = placeOf(pane, harnesses);
	const isOpen =
		pane.exitCode === undefined &&
		(pane.kind === 'agent' || claudes.has(pane.id));

	return place
		? {
				...place,
				sessionId: isOpen ? (pane.agent?.id ?? pane.id) : undefined,
				tab,
			}
		: undefined;
};

/**
 * The values of a tab while its window is open: what is changed goes to the tab and to
 * its session at once, and is kept for the next ones when it is asked for, or by itself
 * when the settings say so.
 *
 * @param subject - what the window is about
 *
 * @returns the values, and what changes, keeps and undoes them
 */
export const useTabValues = ({ harness, path, sessionId, tab }: TabSubject) => {
	const config = useAtomValue(configAtom)!;
	const picks = useAtomValue(sessionPicksAtom);
	const keepsItself = useAtomValue(keepsTabAtom);
	const styleTab = useSetAtom(styleTabAtom);
	const dressTab = useSetAtom(dressTabAtom);
	const styleHarness = useSetAtom(styleHarnessAtom);
	const keepLook = useSetAtom(keepFolderLookAtom);
	const keepStart = useSetAtom(keepStartAtom);
	const changeAccess = useSetAtom(changeAccessOfAtom);
	const pickSession = useSetAtom(pickSessionAtom);
	const queueSession = useSetAtom(queueSessionAtom);
	const [draft, setDraft] = useState<Partial<TabValues>>(() =>
		tab
			? tabValues(tab, harness !== undefined, picks[sessionId ?? ''])
			: {},
	);
	/** How many times it was taken back: the fields start again. */
	const [turn, setTurn] = useState(0);
	const kept = keptValues(config, path, harness);
	const values: TabValues = { ...kept, ...draft };
	const changes = changedValues(draft, kept);

	/** Whether changing the look of the tab keeps it too. */
	const dresses = keepsItself && !harness && tab !== undefined;

	/** Has the tab and its session take what was changed. */
	const show = (change: Partial<TabValues>, next: TabValues) => {
		if (!tab) return;
		if (LOOK_VALUES.some((name) => name in change)) {
			const look = { look: lookOfValues(next), tabId: tab.id };

			// it keeps the look of a route by itself, but for the folders over them all
			if (dresses) void dressTab(look);
			else styleTab(look);
		}
		if (sessionId && SESSION_VALUES.some((name) => name in change)) {
			const pick = only(change, SESSION_VALUES);
			// what is left to Claude is for the next session: this one goes on as it is
			const told = Object.entries(pick).filter(([, value]) => value);

			pickSession({ id: sessionId, pick });
			if (told.length > 0)
				queueSession({ id: sessionId, pick: Object.fromEntries(told) });
		}
	};

	const keep = async (change: Partial<TabValues>) => {
		const next = { ...values, ...change };
		const start = only(change, START_VALUES);
		const has = (names: readonly TabValue[]) =>
			names.some((name) => name in change);

		if (Object.keys(start).length > 0)
			await keepStart({ change: start as Record<string, string>, path });
		if (change.mode !== undefined)
			await changeAccess(
				keyOfFolder(config.agents.access, path) ?? path,
				() => ({ mode: next.mode }),
			);
		if (harness && has(HARNESS_VALUES)) {
			await styleHarness({
				id: harness.id,
				look: {
					...only(change, LOOK_VALUES),
					...(change.description !== undefined && {
						description: change.description,
					}),
					...(change.shortcuts && {
						shortcuts: readShortcuts(
							JSON.stringify(change.shortcuts),
						),
					}),
				},
			});
			// a look kept for its folder too would go before the one of the harness
			if (has(LOOK_VALUES) && ownLook(config.folderLooks, path))
				await keepLook({ path });
			// it tells its tabs itself; a colour is given to each as it opens
			if (tab)
				styleTab({
					tabId: tab.id,
					look: {
						...lookOfValues(next),
						avatar: undefined,
						icon: undefined,
						name: undefined,
					},
				});
		} else if (!harness && !dresses && has(LOOK_VALUES)) {
			const look = lookOfValues(next);

			await keepLook({
				look: Object.values(look).some(Boolean) ? look : undefined,
				path,
			});
		}
	};

	return {
		changes,
		keepsItself,
		kept,
		turn,
		values,
		/** Changes some of the values; a text is kept once it is written. */
		change: (change: Partial<TabValues>, isWriting = false) => {
			setDraft({ ...draft, ...change });
			show(change, { ...values, ...change });
			if (keepsItself && !isWriting) void keep(change);
		},
		/** Keeps for the next ones all that was changed. */
		keepAll: () => keep(changes),
		/** Goes back to what is kept: of one value, or of all of them. */
		undo: (names: readonly TabValue[] = Object.keys(changes) as TabValue[]) => {
			const back = only(kept, names);

			setDraft({ ...draft, ...back });
			setTurn(turn + 1);
			show(back, { ...values, ...back });
		},
		/** Goes back to what the harness says of itself. */
		reset: async () => {
			if (!harness) return;

			await styleHarness({
				id: harness.id,
				look: {
					...Object.fromEntries(
						HARNESS_VALUES.map((name) => [name, '']),
					),
					shortcuts: undefined,
				},
			});
			setDraft(
				Object.fromEntries(
					Object.entries(draft).filter(
						([name]) =>
							!(HARNESS_VALUES as readonly string[]).includes(name),
					),
				),
			);
			setTurn(turn + 1);
			if (tab)
				styleTab({
					tabId: tab.id,
					look: { avatar: undefined, icon: undefined, name: undefined },
				});
		},
	};
};
