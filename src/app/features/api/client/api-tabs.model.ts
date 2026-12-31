import { type HttpEntry } from '../../viewers/http/http.model.ts';

/**
 * Something open in the client: a request of a file, the text of a whole file, or the
 * run of many requests, of a file or of a folder.
 */
export interface ApiTab {
	id: string;
	/** The place of its request in the file. */
	index: number;
	kind: 'request' | 'run' | 'text';
	/** The name of its request: what finds it when the file changed under it. */
	name: string;
	path: string;
	/** Whether it is a look: the next one looked at takes its place. */
	isPreview?: boolean;
}

/** What is open in the client, in order, and which of it is on show. */
export interface ApiOpen {
	activeId?: string;
	tabs: readonly ApiTab[];
}

/** Nothing open. */
export const NOTHING_OPEN: ApiOpen = { tabs: [] };

/**
 * The tab on show.
 *
 * @param open - what is open
 *
 * @returns the tab; nothing with none open
 */
export const activeTab = ({ activeId, tabs }: ApiOpen) =>
	tabs.find(({ id }) => id === activeId) ?? tabs.at(-1);

/**
 * Opens something, or goes to it when it is open already. A look takes the place of the
 * look before; asked for to keep, it stays.
 *
 * @param open - what is open
 * @param wanted - what to open
 *
 * @returns what is open now
 */
export const openTab = (open: ApiOpen, wanted: ApiTab): ApiOpen => {
	const same = open.tabs.find(
		({ index, kind, path }) =>
			path === wanted.path &&
			kind === wanted.kind &&
			(kind !== 'request' || index === wanted.index),
	);

	if (same)
		return {
			activeId: same.id,
			tabs: open.tabs.map((tab) =>
				tab.id === same.id && !wanted.isPreview
					? { ...tab, isPreview: undefined }
					: tab,
			),
		};

	const look = wanted.isPreview
		? open.tabs.findIndex(({ isPreview }) => isPreview)
		: -1;

	return {
		activeId: wanted.id,
		tabs:
			look === -1 ? [...open.tabs, wanted] : open.tabs.with(look, wanted),
	};
};

/**
 * Closes tabs. The one on show gives way to the one after it, or to the last.
 *
 * @param open - what is open
 * @param ids - what goes away
 *
 * @returns what is open now
 */
export const closeTabs = (open: ApiOpen, ids: ReadonlySet<string>): ApiOpen => {
	const at = open.tabs.findIndex(({ id }) => id === activeTab(open)?.id);
	const isLeft = ({ id }: ApiTab) => !ids.has(id);
	const next =
		open.tabs.slice(Math.max(at, 0)).find(isLeft) ??
		open.tabs.findLast(isLeft);

	return { activeId: next?.id, tabs: open.tabs.filter(isLeft) };
};

/**
 * Moves a tab to another place among them.
 *
 * @param open - what is open
 * @param id - the tab
 * @param to - how many are before it once it is there
 *
 * @returns what is open now
 */
export const moveTab = (open: ApiOpen, id: string, to: number): ApiOpen => {
	const moved = open.tabs.find((tab) => tab.id === id);

	if (!moved) return open;

	return {
		...open,
		tabs: open.tabs.filter((tab) => tab !== moved).toSpliced(to, 0, moved),
	};
};

/**
 * Where the request of a tab is in its file: in its place, or where one with its name
 * is when the file changed. One whose name is not known yet is the one in its place.
 *
 * @param tab - the tab
 * @param requests - the requests of its file
 *
 * @returns its place; -1 when it is not there any more
 */
export const placeOf = (tab: ApiTab, requests: readonly HttpEntry[]) =>
	tab.name === '' || requests[tab.index]?.name === tab.name
		? tab.index
		: requests.findIndex(({ name }) => name === tab.name);

/**
 * Follows a change made here to a file: each request is where it was, with the name it
 * has now.
 *
 * @param open - what is open
 * @param path - the file
 * @param requests - its requests, as they are now
 * @param to - where the one in a place is now; nothing for one that was taken away
 *
 * @returns what is open now
 */
export const followChange = (
	open: ApiOpen,
	path: string,
	requests: readonly HttpEntry[],
	to: (index: number) => number | null = (index) => index,
): ApiOpen => {
	const isOf = (tab: ApiTab) => tab.kind === 'request' && tab.path === path;
	const left = closeTabs(
		open,
		new Set(
			open.tabs
				.filter((tab) => isOf(tab) && to(tab.index) === null)
				.map(({ id }) => id),
		),
	);

	return {
		...left,
		tabs: left.tabs.map((tab) => {
			if (!isOf(tab)) return tab;

			const index = to(tab.index) ?? tab.index;

			return { ...tab, index, name: requests[index]?.name ?? tab.name };
		}),
	};
};

/**
 * What to keep of what is open for the next run.
 *
 * @param open - what is open
 * @param isKept - whether a file is there to be opened again: a draft is not
 *
 * @returns what is kept
 */
export const keptTabs = (
	open: ApiOpen,
	isKept: (path: string) => boolean,
): ApiOpen => ({
	...open,
	tabs: open.tabs.filter(({ path }) => isKept(path)),
});

/**
 * Reads what was kept, trusting nothing of it.
 *
 * @param value - what was kept
 *
 * @returns what is open
 */
export const readOpen = (value: unknown): ApiOpen => {
	const given = value as Partial<ApiOpen> | null | undefined;

	if (typeof given !== 'object' || !Array.isArray(given?.tabs))
		return NOTHING_OPEN;

	const tabs = (given.tabs as Array<Partial<ApiTab> | null>).flatMap(
		(tab): ApiTab[] =>
			typeof tab?.id === 'string' &&
			typeof tab.path === 'string' &&
			typeof tab.name === 'string' &&
			Number.isInteger(tab.index) &&
			(tab.kind === 'request' ||
				tab.kind === 'run' ||
				tab.kind === 'text')
				? [
						{
							id: tab.id,
							index: Math.max(tab.index ?? 0, 0),
							isPreview: tab.isPreview === true || undefined,
							kind: tab.kind,
							name: tab.name,
							path: tab.path,
						},
					]
				: [],
	);

	return {
		activeId:
			typeof given.activeId === 'string' ? given.activeId : undefined,
		tabs,
	};
};

/**
 * Whether two tellings of what is open say the same: then the one there was is kept,
 * and nobody that reads it is told of a change that is none.
 *
 * @param before - what was open
 * @param after - what is open
 *
 * @returns whether nothing changed
 */
export const isSameOpen = (before: ApiOpen | undefined, after: ApiOpen) =>
	before !== undefined &&
	before.activeId === after.activeId &&
	before.tabs.length === after.tabs.length &&
	before.tabs.every((tab, at) => {
		const other = after.tabs[at];

		return (
			tab === other ||
			(tab.id === other.id &&
				tab.index === other.index &&
				tab.kind === other.kind &&
				tab.name === other.name &&
				tab.path === other.path &&
				tab.isPreview === other.isPreview)
		);
	});
