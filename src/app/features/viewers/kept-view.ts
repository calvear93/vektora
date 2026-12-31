/** How many views are kept: past it, the one kept longest ago is forgotten. */
const KEPT = 48;

const views = new Map<string, unknown>();

/**
 * How a view was left, for the one that takes its place: going to another tab takes a
 * view off the page, and coming back makes it again.
 *
 * @param name - what it was kept under; nothing for a view that is not kept
 *
 * @returns what was kept; nothing when nothing was
 */
export const keptView = <T>(name: string | undefined) =>
	name === undefined ? undefined : (views.get(name) as T | undefined);

/**
 * Keeps how a view is, under a name: its pane and its file, so that another file in the
 * same pane starts as new.
 *
 * @param name - what to keep it under; nothing for a view that is not kept
 * @param view - how it is
 */
export const keepView = (name: string | undefined, view: unknown) => {
	if (name === undefined) return;

	views.delete(name);
	views.set(name, view);

	for (const oldest of views.keys()) {
		if (views.size <= KEPT) break;

		views.delete(oldest);
	}
};
