import { type GitBranch } from './git.model.ts';

/** The branches that are listed together. */
export interface BranchGroup {
	branches: GitBranch[];
	id: 'found' | 'local' | 'recent' | 'remote';
}

/** How many branches are told apart as the recent ones. */
export const RECENT = 5;

const byDate = (one: GitBranch, other: GitBranch) =>
	Number(other.current) - Number(one.current) ||
	other.date.localeCompare(one.date) ||
	one.name.localeCompare(other.name);

const byName = (one: GitBranch, other: GitBranch) =>
	one.name.localeCompare(other.name);

/**
 * The name of a branch of a remote, without the remote.
 *
 * @param name - `origin/feature/x`
 *
 * @returns `feature/x`
 */
export const withoutRemote = (name: string) =>
	name.slice(name.indexOf('/') + 1);

/**
 * The branches in the order a person looks for them: the current one, the ones worked
 * on lately, the rest of the local ones, and those only the remote has.
 *
 * @param branches - every branch of the repository
 * @param query - what is looked for; with it, there is one list, the closest first
 *
 * @returns the groups that have something
 */
export const groupBranches = (
	branches: readonly GitBranch[],
	query = '',
): BranchGroup[] => {
	const wanted = query.trim().toLowerCase();
	const local = branches.filter(({ remote }) => !remote);
	const followed = new Set(local.map(({ upstream }) => upstream));
	// a remote branch that has its local one is that one
	const remote = branches.filter(
		(branch) => branch.remote && !followed.has(branch.name),
	);

	if (wanted) {
		const words = wanted.split(/\s+/u);
		/** 0 when it is the name, 1 when it starts so, 2 when a part of it does. */
		const distance = ({ name }: GitBranch) => {
			const text = name.toLowerCase();

			if (text === wanted) return 0;
			if (text.startsWith(wanted)) return 1;

			return text.includes(`/${wanted}`) ? 2 : 3;
		};
		const found = [...local, ...remote]
			.filter(({ name }) =>
				words.every((word) => name.toLowerCase().includes(word)),
			)
			.toSorted(
				(one, other) =>
					distance(one) - distance(other) || byDate(one, other),
			);

		return found.length > 0 ? [{ branches: found, id: 'found' }] : [];
	}

	const sorted = local.toSorted(byDate);
	const recent = sorted.slice(0, RECENT);
	const groups: BranchGroup[] =
		sorted.length > RECENT
			? [
					{ branches: recent, id: 'recent' },
					{
						branches: sorted.slice(RECENT).toSorted(byName),
						id: 'local',
					},
				]
			: [{ branches: sorted, id: 'local' }];

	return [
		...groups,
		{ branches: remote.toSorted(byName), id: 'remote' } as const,
	].filter((group) => group.branches.length > 0);
};

/**
 * Whether git takes a name for a branch or a tag.
 *
 * @param name - the name
 *
 * @returns whether it does
 */
export const isRefName = (name: string) =>
	name !== '' &&
	name !== '@' &&
	!/^[-/]|[./]$|\.\.|\/\/|@\{|[\s*:?[\\^~]/u.test(name) &&
	![...name].some((letter) => letter < ' ' || letter === '\u007F') &&
	name
		.split('/')
		.every((part) => !part.startsWith('.') && !part.endsWith('.lock'));
