import { atom } from 'jotai';
import { stripTabs } from '../tabs.model.ts';
import { recentTabsAtom, workspaceAtom } from '../workspace.store.ts';
import { tabAt } from './recent.model.ts';

/** The tabs a switcher shows, as they were when it opened, and the one chosen. */
export interface Switching {
	ids: readonly string[];
	index: number;
}

/** The switcher of tabs, while it is open. */
export const switchingAtom = atom<Switching | null>(null);

/**
 * Opens the switcher on the tab used before this one, or goes on to the next: forward
 * (1) or backward (-1), around the ends. With one tab there is nothing to switch to.
 */
export const switchTabAtom = atom(null, (get, set, step: number) => {
	const open = get(switchingAtom);

	if (open) {
		const count = open.ids.length;

		set(switchingAtom, {
			...open,
			index: (((open.index + step) % count) + count) % count,
		});

		return;
	}

	const strip = stripTabs(get(workspaceAtom)).map(({ id }) => id);
	const ids = get(recentTabsAtom).filter((id) => strip.includes(id));

	if (ids.length < 2) return;

	set(switchingAtom, { ids, index: step > 0 ? 1 : ids.length - 1 });
});

/** Chooses a tab of the switcher without going to it yet. */
export const pointSwitchAtom = atom(null, (get, set, index: number) => {
	const open = get(switchingAtom);

	if (open && index >= 0 && index < open.ids.length)
		set(switchingAtom, { ...open, index });
});

/** Shuts the switcher, and goes to the tab that was chosen unless it is given up. */
export const endSwitchAtom = atom(null, (get, set, isGivenUp = false) => {
	const open = get(switchingAtom);

	if (!open) return;

	set(switchingAtom, null);

	const id = open.ids[open.index];
	const workspace = get(workspaceAtom);

	if (!isGivenUp && workspace.tabs.some((tab) => tab.id === id))
		set(workspaceAtom, { ...workspace, activeTabId: id });
});

/** Goes to the tab a number names: the ninth is the last one. */
export const goToTabAtom = atom(null, (get, set, place: number) => {
	const workspace = get(workspaceAtom);
	const id = tabAt(workspace, place);

	if (id && id !== workspace.activeTabId)
		set(workspaceAtom, { ...workspace, activeTabId: id });
});
