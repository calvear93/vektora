import {
	isDraft,
	keptApi,
	readTab,
	type SavedTab,
	saveTab,
	type Tab,
	tabTitle,
} from './tabs.model.ts';

/** A tab that was closed, as it can be opened again. */
export interface ClosedTab {
	/** When it was closed, in milliseconds. */
	at: number;
	id: string;
	tab: SavedTab;
	/** The name it had. */
	title: string;
}

/** How many closed tabs are kept. */
export const HISTORY_SIZE = 100;

/**
 * What is kept of a tab that closes. A draft is in no file, and a flow is opened from
 * its own list: a tab with nothing else leaves nothing.
 *
 * @param tab - the tab
 * @param id - an id for the entry
 * @param at - now, in milliseconds
 *
 * @returns the entry; nothing when there is nothing to open again
 */
export const closedTab = (
	tab: Tab,
	id: string,
	at: number,
): ClosedTab | undefined => {
	const panes = tab.panes.filter(
		({ agent, api, document, kind }) =>
			(kind === 'http' && keptApi({ api }).tabs.length > 0) ||
			kind === 'query' ||
			kind === 'browser' ||
			kind === 'regex' ||
			kind === 'terminal' ||
			(kind === 'agent' && Boolean(agent?.harnessId)) ||
			(kind === 'document' && !isDraft(document?.path ?? '')),
	);

	if (panes.length === 0) return undefined;

	const saved = saveTab(tab, panes);

	return {
		at,
		id,
		title: tabTitle(tab),
		tab: {
			...saved,
			panes: saved.panes.map((pane, index) => {
				const { agent } = panes[index];

				return agent
					? {
							...pane,
							agent: {
								harnessId: agent.harnessId,
								providerId: agent.providerId,
							},
						}
					: pane;
			}),
		},
	};
};

/**
 * The history with one more tab, the last one closed first.
 *
 * @param history - the closed tabs
 * @param entry - the one that closes
 *
 * @returns the history, no longer than it may be
 */
export const remember = (
	history: readonly ClosedTab[],
	entry: ClosedTab,
): ClosedTab[] => [entry, ...history].slice(0, HISTORY_SIZE);

/**
 * Reads the kept history, trusting nothing of it.
 *
 * @param value - what was kept
 *
 * @returns the closed tabs, the last one first
 */
export const readHistory = (value: unknown): ClosedTab[] =>
	(Array.isArray(value) ? value : [])
		.slice(0, HISTORY_SIZE)
		.flatMap((entry: null | Record<string, unknown>): ClosedTab[] => {
			const tab = readTab(entry?.tab);

			return entry &&
				tab &&
				typeof entry.id === 'string' &&
				typeof entry.at === 'number' &&
				typeof entry.title === 'string'
				? [{ at: entry.at, id: entry.id, tab, title: entry.title }]
				: [];
		});
