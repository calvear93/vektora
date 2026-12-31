import { type Harness } from '../../ipc/ipc.model.ts';
import { searchHarnesses } from './agents.model.ts';

/** Which harnesses are listed: all, some, or the ones of a folder of the settings. */
export type HarnessFilter = 'all' | 'open' | 'pinned' | `root:${string}`;

/**
 * How many agents of each harness are open.
 *
 * @param panes - the terminals with an agent
 *
 * @returns the count of each harness, by id; the ones with none are left out
 */
export const runningOf = (
	panes: ReadonlyArray<{ agent?: { harnessId: string } }>,
) => {
	const counts = new Map<string, number>();

	for (const { agent } of panes)
		if (agent)
			counts.set(agent.harnessId, (counts.get(agent.harnessId) ?? 0) + 1);

	return counts;
};

/**
 * The folders of the settings that hold harnesses, each once. A folder that is itself
 * a harness is not one to filter by.
 *
 * @param harnesses - the harnesses
 *
 * @returns the folders, in the order they are found
 */
export const rootsOf = (harnesses: readonly Harness[]) => [
	...new Set(
		harnesses
			.filter(({ isRoot, root }) => !isRoot && root)
			.map(({ root }) => root),
	),
];

/**
 * The harnesses to list: the ones the filter lets through and that match what was
 * typed, the pinned ones first and in their order.
 *
 * @param harnesses - the harnesses, in the order they are offered
 * @param options - what is asked for
 * @param options.filter - which ones
 * @param options.pinned - the ids of the pinned ones, in order
 * @param options.running - how many agents of each are open
 * @param options.search - what was typed
 *
 * @returns the harnesses to list
 */
export const filterHarnesses = (
	harnesses: readonly Harness[],
	{
		filter,
		pinned,
		running,
		search,
	}: {
		filter: HarnessFilter;
		pinned: readonly string[];
		running: ReadonlyMap<string, number>;
		search: string;
	},
) => {
	const found = searchHarnesses(harnesses, search).filter((harness) => {
		if (filter === 'all') return true;
		if (filter === 'pinned') return pinned.includes(harness.id);
		if (filter === 'open') return running.has(harness.id);

		return `root:${harness.root}` === filter;
	});

	return [
		...pinned.flatMap((id) => found.filter((harness) => harness.id === id)),
		...found.filter(({ id }) => !pinned.includes(id)),
	];
};

/**
 * A page of a list. A page past the last one is the last one: the list may have become
 * shorter while it was being looked at.
 *
 * @param items - the whole list
 * @param page - the page asked for, from 1
 * @param size - how many to a page
 *
 * @returns what the page holds, which one it is and how many there are
 */
export const pageOf = <T>(items: readonly T[], page: number, size: number) => {
	const pages = Math.max(1, Math.ceil(items.length / size));
	const current = Math.min(Math.max(1, page), pages);

	return {
		items: items.slice((current - 1) * size, current * size),
		page: current,
		pages,
	};
};
