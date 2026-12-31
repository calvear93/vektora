import { mainTab, stripTabs, type Workspace } from '../tabs.model.ts';

/*
 * The tabs in the order they were last on show: what a switcher of tabs goes through,
 * and where the window goes when the tab on show is closed.
 */

/**
 * The order after a change of the tabs: the one on show first, the ones that are gone
 * out of it, the ones that were never on show after the rest.
 *
 * @param recent - the ids of the tabs, the last one on show first
 * @param workspace - the tabs after the change
 *
 * @returns the ids in their new order; the same list when nothing of it changed
 */
export const recentAfter = (
	recent: readonly string[],
	workspace: Workspace,
): readonly string[] => {
	const strip = stripTabs(workspace).map(({ id }) => id);
	const shown = mainTab(workspace)?.id;
	const known = recent.filter((id) => id !== shown && strip.includes(id));
	const next = [
		...(shown === undefined ? [] : [shown]),
		...known,
		...strip.filter((id) => id !== shown && !known.includes(id)),
	];

	return next.length === recent.length &&
		next.every((id, index) => id === recent[index])
		? recent
		: next;
};

/**
 * Where the window goes when the tab on show is closed: to the one that was on show
 * before it, as a switcher would. A file under a tab, or what was in a bar, keeps going
 * where the tabs send it: to its own tab, or to what is on show.
 *
 * @param before - the tabs before the change
 * @param after - the tabs after it
 * @param recent - the ids of the tabs before the change, the last one on show first
 *
 * @returns the tabs after the change, the one used before on show
 */
export const closedTo = (
	before: Workspace,
	after: Workspace,
	recent: readonly string[],
): Workspace => {
	const closed = mainTab(before);

	if (
		!closed ||
		closed.parentId ||
		before.activeTabId !== closed.id ||
		after.tabs.some(({ id }) => id === closed.id)
	)
		return after;

	const strip = stripTabs(after);
	const earlier = recent.find(
		(id) => id !== closed.id && strip.some((tab) => tab.id === id),
	);

	return earlier === undefined || earlier === after.activeTabId
		? after
		: { ...after, activeTabId: earlier };
};

/**
 * The tab a number names, as the keys 1 to 9 do: the ninth is always the last one.
 *
 * @param workspace - the tabs
 * @param place - the number, from 1
 *
 * @returns the id of the tab; nothing when there are not that many
 */
export const tabAt = (workspace: Workspace, place: number) => {
	const strip = stripTabs(workspace);

	return (place >= 9 ? strip.at(-1) : strip[place - 1])?.id;
};

/**
 * The modifiers that are held while a switcher is gone through, by its shortcut: it
 * goes to the tab when they are let go. Shift only counts when it is the only one, since
 * with another it is what goes backwards.
 *
 * @param keys - the shortcut (`'ctrl+tab'`)
 * @param isApple - whether `mod` stands for ⌘
 *
 * @returns the names of the modifiers; none when the shortcut is a key alone
 */
export const heldOf = (keys: string, isApple: boolean) => {
	const parts = keys
		.toLowerCase()
		.split('+')
		.slice(0, -1)
		.map((part) => (part === 'mod' ? (isApple ? 'meta' : 'ctrl') : part));
	const firm = parts.filter((part) => part !== 'shift');

	return firm.length > 0 ? firm : parts;
};
