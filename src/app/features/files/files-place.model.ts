import {
	isDraft,
	isFile,
	type Pane,
	type Tab,
} from '../workspace/tabs.model.ts';
import { nativePath, parentOf, tidyPath } from './files.model.ts';

/** The folder a pane works in, as it was told or as it was started. */
const folderOf = (pane: Pane | undefined) =>
	pane && pane.kind !== 'document' && pane.kind !== 'flow'
		? pane.cwd || pane.launch.cwd || undefined
		: undefined;

/**
 * Whether a folder holds a path, at any depth.
 *
 * @param folder - the folder
 * @param path - the path
 *
 * @returns whether it does; a folder holds itself
 */
export const holds = (folder: string, path: string) => {
	const base = tidyPath(folder).replace(/\/$/u, '').toLowerCase();
	const tidy = tidyPath(path).toLowerCase();

	return tidy === base || tidy.startsWith(`${base}/`);
};

/**
 * The folder whose files belong with a pane: where its terminal or its agent is, the
 * repository a change is of, or the folder a flow works in. A file belongs with the
 * terminal it was opened from while that folder holds it, and with its own otherwise.
 *
 * @param tabs - the tabs there are
 * @param pane - the pane
 * @param flowFolder - the folder a flow works in, by the id of the flow
 *
 * @returns the folder; nothing for what is in none
 */
export const placeOf = (
	tabs: readonly Tab[],
	pane: Pane | undefined,
	flowFolder: (flowId: string) => string | undefined,
): string | undefined => {
	if (!pane) return undefined;
	if (pane.kind === 'flow')
		return (pane.flowId && flowFolder(pane.flowId)) || undefined;
	if (pane.kind !== 'document') return folderOf(pane);

	const path = pane.document?.path;

	const tab = tabs.find(({ panes }) =>
		panes.some(({ id }) => id === pane.id),
	);
	const owner = tabs.find(({ id }) => id === tab?.parentId);
	const beside = [...(tab?.panes ?? []), ...(owner?.panes ?? [])]
		.map(folderOf)
		.filter((folder) => folder !== undefined);

	// it is in no file yet: it goes with what it was written from
	if (!path || isDraft(path)) return beside[0] ?? pane.cwd;

	const near = beside.find((folder) => holds(folder, path));

	return near ?? parentOf(path);
};

/**
 * The tab a file goes under when it is opened: the terminal, the agent or the panel
 * it belongs with. It is the current tab while the file is of its folder, or was
 * pressed in the tree that follows it; else the tab whose folder holds the file, the
 * nearest one; else the current tab, as a file of no folder on show.
 *
 * @param tabs - the tabs there are
 * @param activeTabId - the tab on show
 * @param path - the file
 * @param root - the folder of the tree it was pressed in, when it was in one
 *
 * @returns the id of the tab; nothing for a file that stays on its own
 */
export const ownerFor = (
	tabs: readonly Tab[],
	activeTabId: string | null | undefined,
	path: string,
	root?: string,
): string | undefined => {
	// nothing goes under a file, nor under what is in a bar
	const hosts = tabs.filter(
		(tab) => !tab.dock && !tab.parentId && !isFile(tab),
	);
	const active = tabs.find(({ id }) => id === activeTabId);
	const current = active?.dock
		? undefined
		: hosts.find(({ id }) => id === (active?.parentId ?? active?.id));
	const foldersOf = ({ panes }: Tab) =>
		panes.map(folderOf).filter((folder) => folder !== undefined);

	if (
		current &&
		foldersOf(current).some(
			(folder) =>
				holds(folder, path) ||
				// a tree of its repository, or one pinned over it
				(root !== undefined && holds(root, folder)),
		)
	)
		return current.id;

	let nearest: { depth: number; id: string } | undefined;

	for (const tab of hosts)
		for (const folder of foldersOf(tab)) {
			const depth = tidyPath(folder).length;

			if (holds(folder, path) && depth > (nearest?.depth ?? -1))
				nearest = { depth, id: tab.id };
		}

	return nearest?.id ?? current?.id;
};

/** A step of a path: how it is written, and the folder it is. */
export interface PathStep {
	label: string;
	path: string;
}

/**
 * A path in its steps, from the drive or the root down to the folder itself.
 *
 * @param path - the path of a folder
 *
 * @returns its steps
 */
export const pathSteps = (path: string): PathStep[] => {
	const tidy = tidyPath(path);
	const steps: PathStep[] = [{ label: '', path: tidy }];

	for (let at = tidy; parentOf(at) !== at; at = parentOf(at))
		steps.unshift({ label: '', path: parentOf(at) });

	return steps.map(({ path: whole }) => ({
		path: whole,
		// a drive and the root are written whole: `C:`, `/`
		label:
			whole === '/'
				? '/'
				: (whole.split('/').findLast(Boolean) ?? nativePath(whole)),
	}));
};

/**
 * Which steps of a path are left out when it does not fit: the ones in its middle.
 * The first says where it is and the last what it is: they stay.
 *
 * @param widths - how wide each step is, with what parts it from the next
 * @param room - how wide all may be
 * @param more - how wide what stands for the ones left out is
 *
 * @returns the first and the one after the last that are left out; the same with none
 */
export const leftOut = (
	widths: readonly number[],
	room: number,
	more: number,
): [from: number, to: number] => {
	const total = widths.reduce((sum, width) => sum + width, 0);
	const last = widths.length - 1;

	if (total <= room || last < 2) return [0, 0];

	let used = total + more;
	let to = 1;

	while (to < last && used > room) {
		used -= widths[to];
		to += 1;
	}

	return [1, to];
};
