import { type GraphCommit } from './git.model.ts';

/** A commit in the graph: the lane it sits in, and the lines that meet at it. */
export interface GraphRow {
	/** The lane of the commit. */
	column: number;
	commit: GraphCommit;
	/** The lanes that leave the commit downwards, to its parents. */
	down: number[];
	/** The lanes that only pass by, from top to bottom. */
	through: number[];
	/** The lanes that come to the commit from above, from its children. */
	up: number[];
}

export interface Graph {
	rows: GraphRow[];
	/** How many lanes the widest row has. */
	width: number;
}

/**
 * Lays the commits of a repository out as a graph: each in a lane, with the lines
 * that join it to its children above and its parents below. A lane is a line of
 * history waiting for a commit; a commit takes the first lane that waits for it, and
 * hands it to its first parent.
 *
 * @param commits - the commits, newest first, each before its parents
 *
 * @returns the rows of the graph, in the same order
 */
export const layoutGraph = (commits: readonly GraphCommit[]): Graph => {
	// the commit each lane waits for; a free lane waits for none
	const lanes: Array<string | null> = [];
	const free = () => {
		const index = lanes.indexOf(null);

		return index === -1 ? lanes.length : index;
	};
	let width = 0;

	const rows = commits.map((commit): GraphRow => {
		const up = lanes.flatMap((waits, lane) =>
			waits === commit.hash ? [lane] : [],
		);
		// the tip of a branch waits in no lane: it takes a free one
		const column = up[0] ?? free();
		const through = lanes.flatMap((waits, lane) =>
			waits === null || waits === commit.hash ? [] : [lane],
		);

		// the lanes of its children end here; its own goes on to its first parent
		for (const lane of up) lanes[lane] = null;
		lanes[column] = null;

		const down = commit.parents.map((parent, index) => {
			const waiting = lanes.indexOf(parent);

			// another line of history already leads there: this one joins it
			if (waiting !== -1) return waiting;

			const lane = index === 0 ? column : free();

			lanes[lane] = parent;

			return lane;
		});

		while (lanes.length > 0 && lanes.at(-1) === null) lanes.pop();

		width = Math.max(width, column + 1, ...down.map((lane) => lane + 1));
		width = Math.max(width, ...through.map((lane) => lane + 1));

		return { column, commit, down, through, up };
	});

	return { rows, width };
};

/**
 * The commits that say what is looked for: in their message, their author, their
 * hash, or the names that point at them.
 *
 * @param commits - the commits
 * @param query - what is looked for: every word has to be somewhere
 *
 * @returns the ones that do, in the same order
 */
export const findCommits = (commits: readonly GraphCommit[], query: string) => {
	const words = query.trim().toLowerCase().split(/\s+/u).filter(Boolean);

	return commits.filter(({ author, hash, refs, subject }) => {
		const text = [subject, author, ...refs].join('\n').toLowerCase();

		return words.every(
			(word) => text.includes(word) || hash.startsWith(word),
		);
	});
};

/** What points at a commit, told apart for how it is drawn. */
export interface GraphRef {
	kind: 'head' | 'local' | 'remote' | 'tag';
	name: string;
}

/** The tone each kind of name is drawn in. */
export const REF_TONES = {
	head: 'success',
	local: 'info',
	remote: 'neutral',
	tag: 'warning',
} as const;

/**
 * The branches and tags that point at a commit.
 *
 * @param refs - what git names: `HEAD`, `main`, `origin/main`, `tag: v1`
 * @param remotes - the names of the remote branches
 *
 * @returns each one with its kind; the branch the folder is on first
 */
export const readRefs = (
	refs: readonly string[],
	remotes: ReadonlySet<string>,
): GraphRef[] => {
	const isHead = refs.includes('HEAD');
	const named = refs.filter((name) => name !== 'HEAD');

	// a detached HEAD points at the commit itself, at no branch
	if (isHead && !named.some((name) => !name.startsWith('tag: ')))
		return [
			{ kind: 'head', name: 'HEAD' },
			...named.map((name): GraphRef => ({
				kind: 'tag',
				name: name.slice(5),
			})),
		];

	return named.map((name, index): GraphRef => {
		if (name.startsWith('tag: '))
			return { kind: 'tag', name: name.slice(5) };
		if (remotes.has(name)) return { kind: 'remote', name };

		// git names the branch of HEAD first
		return { kind: isHead && index === 0 ? 'head' : 'local', name };
	});
};
