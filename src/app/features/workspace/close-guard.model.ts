import { type Pane, type Tab } from './tabs.model.ts';

/** How many open tabs make closing the window worth a question. */
export const MANY_TABS = 8;

/** When closing asks first, as the settings say it. */
export type ConfirmClose = 'always' | 'never' | 'running';

/** What is asked before something that runs is closed. */
export interface CloseQuestion {
	/** The pane or the tab; none for the window, nor for several tabs. */
	id?: string;
	/** The tabs, when several close at once: asked about in one question. */
	ids?: string[];
	kind: 'pane' | 'tab' | 'tabs' | 'window';
	/** The panes that would be ended, by id: terminals at work, agents, tasks. */
	running: string[];
	/** How many tabs the window has, when it is the window that closes. */
	tabs: number;
	/** The panes with changes that are not saved, by id, when the window closes. */
	unsaved?: string[];
}

/**
 * Reads how the settings say closing asks.
 *
 * @param value - what the settings hold
 *
 * @returns the mode; `running` for anything else
 */
export const confirmCloseOf = (value: unknown): ConfirmClose =>
	value === 'always' || value === 'never' ? value : 'running';

/**
 * The panes that closing would cut short: an agent that has not ended, and a
 * terminal that runs something besides its shell.
 *
 * @param panes - the panes that would close
 * @param busy - the panes whose terminal runs something
 *
 * @returns their ids
 */
export const runningIn = (
	panes: readonly Pane[],
	busy: ReadonlySet<string>,
): string[] =>
	panes
		.filter(
			(pane) =>
				pane.exitCode === undefined &&
				(pane.kind === 'agent' || busy.has(pane.id)),
		)
		.map(({ id }) => id);

/**
 * Whether closing asks first. A pane or a tab asks only for what it would end; the
 * window also when it holds many tabs, and always when the settings say so. A window
 * with changes that are not saved always asks.
 *
 * @param question - what would close and what runs in it
 * @param mode - how the settings say closing asks
 *
 * @returns whether to ask
 */
export const asksBeforeClosing = (
	{ kind, running, tabs, unsaved = [] }: CloseQuestion,
	mode: ConfirmClose,
) => {
	// what was typed is never thrown away unasked, whatever the settings say
	if (unsaved.length > 0) return true;
	if (mode === 'never') return false;
	if (running.length > 0) return true;
	if (kind !== 'window') return false;

	return mode === 'always' ? tabs > 0 : tabs > MANY_TABS;
};

/** A tab that would close, and what is lost with it. */
export interface ClosingTab {
	/** Where going to it leads: the pane with something to lose, or its current one. */
	paneId: string;
	/** Its panes that would be ended. */
	running: Pane[];
	tab: Tab;
	/** Its panes with changes that are not saved. */
	unsaved: Pane[];
}

/** What is lost comes first: what was typed, then what runs. */
const rankOf = ({ running, unsaved }: ClosingTab) => {
	if (unsaved.length > 0) return 0;

	return running.length > 0 ? 1 : 2;
};

/**
 * The tabs a question is about, as they are now: the ones with something to lose first,
 * and each kind in the order of the tabs.
 *
 * @param question - what would close
 * @param tabs - the tabs of the window
 *
 * @returns the tabs that would close
 */
export const closingTabs = (
	{ id, ids, kind, running, unsaved = [] }: CloseQuestion,
	tabs: readonly Tab[],
): ClosingTab[] =>
	tabs
		.filter((tab) => {
			if (kind === 'window') return true;
			if (kind === 'pane')
				return tab.panes.some((pane) => pane.id === id);

			return kind === 'tab' ? tab.id === id : ids?.includes(tab.id);
		})
		.map((tab) => {
			const lost = (all: readonly string[]) =>
				tab.panes.filter((pane) => all.includes(pane.id));
			const [ends, changed] = [lost(running), lost(unsaved)];

			return {
				paneId: (changed[0] ?? ends[0])?.id ?? tab.activePaneId,
				running: ends,
				tab,
				unsaved: changed,
			};
		})
		.toSorted((one, other) => rankOf(one) - rankOf(other));
