import { toast } from '#libs/ui-core';
import { atom, getDefaultStore } from 'jotai';
import { errorWords } from '../../ipc/error-words.ts';
import { type BrowserAsk, type BrowserState } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { configAtom } from '../../store/config.store.ts';
import { openTab } from '../workspace/tabs.model.ts';
import {
	activePaneAtom,
	focusPaneAtom,
	workspaceAtom,
} from '../workspace/workspace.store.ts';
import { linkPlaceOf, opensHere, siteOf } from './browser.model.ts';

/** Whether pages can be seen inside the app: only where the system has a view for them. */
export const browserAvailableAtom = atom(false);

/** What each page is at, by its pane. */
export const pageStatesAtom = atom<ReadonlyMap<string, BrowserState>>(
	new Map(),
);

/** What the pages ask for, the oldest first. */
export const pageAsksAtom = atom<readonly BrowserAsk[]>([]);

/** The pages on their way to another window: this one is not to close them. */
export const leavingPages = new Set<string>();

/** Opens a page in a tab; the one that is at it already is gone to. */
export const openPageAtom = atom(
	null,
	(get, set, url?: string, title?: string) => {
		const workspace = get(workspaceAtom);
		const open = workspace.tabs
			.flatMap(({ panes }) => panes)
			.find((pane) => url && pane.kind === 'browser' && pane.url === url);

		if (open) {
			set(focusPaneAtom, open.id);

			return open.id;
		}

		const paneId = crypto.randomUUID();

		set(
			workspaceAtom,
			openTab(workspace, {
				id: paneId,
				// what is beside it goes on being of where the person was
				cwd: get(activePaneAtom)?.cwd,
				kind: 'browser',
				launch: { args: [], command: '' },
				title: url ? siteOf(url) : (title ?? ''),
				url: url ?? '',
			}),
		);

		return paneId;
	},
);

/**
 * Opens a link in the browser of the person.
 *
 * @param url - the link
 */
export const openOutside = (url: string) =>
	void ipc()
		.files.openExternal(url)
		.catch((error: unknown) =>
			toast(errorWords(error), { tone: 'danger' }),
		);

/**
 * Opens a link where the settings say. It is the only way a link is opened, but for the
 * ones that begin a session: those are always of the browser of the person.
 *
 * @param url - the link
 * @param options - whether the other place is asked for
 */
export const openLink = (url: string, { isOther = false } = {}) => {
	const { get, set } = getDefaultStore();
	const isHere = opensHere(url, {
		isAvailable: get(browserAvailableAtom),
		isOther,
		place: linkPlaceOf(get(configAtom)?.window.openLinks),
	});

	if (isHere) set(openPageAtom, url);
	else openOutside(url);
};
