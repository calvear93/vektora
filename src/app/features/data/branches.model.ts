import { type DbStep } from '../../ipc/ipc.model.ts';

/** A branch of the tree, as one text: its connection and the way to it. */
export const branchId = (id: string, path: readonly DbStep[] = []) =>
	JSON.stringify([id, ...path.map(({ kind, name }) => [kind, name])]);

/** The branches that were read, by their text: a tree asks for each of its rows often. */
const readBranches = new Map<string, { id: string; path: readonly DbStep[] }>();

/** How many are kept: the tables of a large server, and no more. */
const READ_BRANCHES = 50_000;

/**
 * The connection and the way of a branch. What it gives is shared, and is not to be
 * changed.
 *
 * @param branch - the branch, as `branchId` writes it
 *
 * @returns its connection and its way
 */
export const readBranch = (
	branch: string,
): { id: string; path: readonly DbStep[] } => {
	const known = readBranches.get(branch);

	if (known) return known;

	const [id, ...path] = JSON.parse(branch) as [
		string,
		...Array<[DbStep['kind'], string]>,
	];
	const read = { id, path: path.map(([kind, name]) => ({ kind, name })) };

	if (readBranches.size >= READ_BRANCHES) readBranches.clear();
	readBranches.set(branch, read);

	return read;
};

/** The kinds that are put apart in a schema, in their order. */
export const GROUPED = ['table', 'view', 'routine'] as const;

/** A kind of thing that is put apart from the others of its schema. */
export type GroupedKind = (typeof GROUPED)[number];

/** What marks a folder of the tree that the server knows nothing of. */
const GROUP = 'group';

/**
 * The folder of a kind of thing in a branch, as a branch of its own.
 *
 * @param id - the connection
 * @param path - the way to what holds it
 * @param kind - the kind of what is in it
 *
 * @returns the folder, as one text
 */
export const groupId = (
	id: string,
	path: readonly DbStep[],
	kind: GroupedKind,
) =>
	JSON.stringify([
		id,
		...path.map((step) => [step.kind, step.name]),
		[GROUP, kind],
	]);

/**
 * What a folder of the tree has.
 *
 * @param branch - a branch
 *
 * @returns the kind of what is in it; nothing for a branch of the server
 */
export const groupOf = (branch: string): GroupedKind | undefined => {
	const last = readBranch(branch).path.at(-1);

	return (last?.kind as string) === GROUP
		? (last!.name as GroupedKind)
		: undefined;
};
