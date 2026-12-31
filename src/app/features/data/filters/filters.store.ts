import { atom } from 'jotai';
import {
	type DbConnection,
	type DbStep,
	type ObjectFilter,
} from '../../../ipc/ipc.model.ts';
import { configOf, updateConfigAtom } from '../../../store/config.store.ts';
import { branchId, readBranch } from '../branches.model.ts';
import { isSeen } from './filter.model.ts';

/** The branch whose filter is being written, while its dialog is open. */
export const filterAskAtom = atom<string | null>(null);

/** The filters there are, by their name. */
export const filtersAtom = atom((get) =>
	(get(configOf('data'))?.data.filters ?? []).toSorted((one, other) =>
		one.name.localeCompare(other.name),
	),
);

const NONE: Readonly<Record<string, string>> = {};

/** The filter each branch has, by its id. */
export const filterUsesAtom = atom(
	(get) => get(configOf('data'))?.data.filterOf ?? NONE,
);

/**
 * The filter of a branch, or of the nearest one that holds it and says something; and the
 * branch that says it.
 */
export const filterOfAtom = atom((get) => {
	const data = get(configOf('data'))?.data;
	const byId = new Map(data?.filters.map((one) => [one.id, one]));

	return (
		id: string,
		path: readonly DbStep[],
	): { branch: string; filter?: ObjectFilter } | undefined => {
		for (let length = path.length; length >= 0; length -= 1) {
			const branch = branchId(id, path.slice(0, length));
			const chosen = data?.filterOf[branch];

			// one that says «none» is not filtered by what is over it either
			if (chosen !== undefined)
				return { branch, filter: byId.get(chosen) };
		}

		return undefined;
	};
});

/** Tells which branches of a connection are seen. */
export const isSeenAtom = atom((get) => {
	const hidesSystem = get(configOf('data'))?.data.hideSystem ?? true;
	const filterOf = get(filterOfAtom);

	return (connection: DbConnection, path: readonly DbStep[]) =>
		isSeen(
			{
				connection,
				filterAt: (holder) => filterOf(connection.id, holder)?.filter,
				hidesSystem,
			},
			path,
		);
});

/** Chooses the filter of a branch: empty for none, and nothing for the one over it. */
export const chooseFilterAtom = atom(
	null,
	(_get, set, { branch, filterId }: { branch: string; filterId?: string }) =>
		set(updateConfigAtom, (config) => {
			const { [branch]: _before, ...rest } = config.data.filterOf;

			return {
				...config,
				data: {
					...config.data,
					filterOf:
						filterId === undefined
							? rest
							: { ...rest, [branch]: filterId },
				},
			};
		}),
);

/** Keeps a filter and puts it on a branch. */
export const saveFilterAtom = atom(
	null,
	(_get, set, { branch, filter }: { branch: string; filter: ObjectFilter }) =>
		set(updateConfigAtom, (config) => ({
			...config,
			data: {
				...config.data,
				filterOf: { ...config.data.filterOf, [branch]: filter.id },
				filters: [
					...config.data.filters.filter(({ id }) => id !== filter.id),
					filter,
				],
			},
		})),
);

/** Forgets a filter, everywhere it is used. */
export const removeFilterAtom = atom(null, (_get, set, filterId: string) =>
	set(updateConfigAtom, (config) => ({
		...config,
		data: {
			...config.data,
			defaultFilter:
				config.data.defaultFilter === filterId
					? ''
					: config.data.defaultFilter,
			filterOf: Object.fromEntries(
				Object.entries(config.data.filterOf).filter(
					([, chosen]) => chosen !== filterId,
				),
			),
			filters: config.data.filters.filter(({ id }) => id !== filterId),
		},
	})),
);

/** Forgets which filters a connection had: it is gone. */
export const forgetFiltersAtom = atom(null, (get, set, id: string) => {
	const chosen = get(configOf('data'))?.data.filterOf ?? {};
	const isMine = (branch: string) => readBranch(branch).id === id;

	if (!Object.keys(chosen).some(isMine)) return;

	return set(updateConfigAtom, (config) => ({
		...config,
		data: {
			...config.data,
			filterOf: Object.fromEntries(
				Object.entries(config.data.filterOf).filter(
					([branch]) => !isMine(branch),
				),
			),
		},
	}));
});
