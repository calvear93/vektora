import {
	type GitAction,
	type GitBranch,
	type GitFile,
	type GitStatus,
	type GraphCommit,
	type Worktree,
} from '../features/git/git.model.ts';
import { type FolderChange, type GitBridge } from './ipc.model.ts';

/** A file of the preview before a change, and after it. */
const BEFORE = `import { health } from './health.ts';
import { sessions, users } from './handlers.ts';

export const routes = [
	{ path: '/health', handler: health },
	{ path: '/users', handler: users },
	{ path: '/sessions', handler: sessions },
];
`;

/** The file as it is on the disk of the preview: what git is asked about is what is shown. */
export const DEMO_ROUTES = `import { health } from './health.ts';
import { sessions } from './handlers.ts';
import { listUsers, readUser } from './users.ts';

export const routes = [
	{ path: '/health', handler: health },
	{ path: '/users', handler: listUsers },
	{ path: '/users/:id', handler: readUser },
	{ path: '/sessions', handler: sessions },
];
`;

const USERS_BASE = [
	"import { sql } from './database.ts';",
	'',
	'export const listUsers = () => sql`select id, name from users`;',
	'',
	'export const readUser = (id: string) =>',
	'	sql`select id, name from users where id = ${id}`;',
	'',
	'const PAGE = 20;',
	'',
	'export const countUsers = () => sql`select count(*) from users`;',
	'',
].join('\n');

/** What each side of the merge of the preview made of it. */
const USERS_OURS = USERS_BASE.replace(
	'select id, name from users`',
	'select id, name, mail from users`',
)
	.replace('const PAGE = 20;', 'const PAGE = 50;')
	.replace(
		'import { sql }',
		"import { cache } from './cache.ts';\nimport { sql }",
	);
const USERS_THEIRS = USERS_BASE.replace(
	'select id, name from users`',
	'select id, name from users where active`',
)
	.replace('const PAGE = 20;', 'export const PAGE = 20;')
	.replace(
		'select count(*) from users`',
		'select count(*) from users where active`',
	);

const MARKED = USERS_OURS.replace(
	'const PAGE = 50;',
	[
		'<<<<<<< HEAD',
		'const PAGE = 50;',
		'=======',
		'export const PAGE = 20;',
		'>>>>>>> feature/users',
	].join('\n'),
);

const ROOT = '~/projects/api';

const README_BEFORE = '# Sessions API\n\nLists users and sessions.\n';
const README_AFTER =
	'# Sessions API\n\nLists users and sessions.\n\n## Start\n\n```sh\nnpm start\n```\n';
const TODO = 'Ask how long a session lasts\nWrite the tests of users.ts\n';

const at = (day: number) => `2026-12-${day}T10:00:00Z`;

/** A small history for the preview: a branch that left main and came back, and one that has not. */
const GRAPH: GraphCommit[] = [
	{
		author: 'You',
		date: at(21),
		hash: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678',
		parents: ['b2c3d4e5f60718293a4b5c6d7e8f901234567890'],
		refs: ['HEAD', 'main'],
		subject: 'feat(api): list the sessions',
	},
	{
		author: 'Ana',
		date: at(20),
		hash: 'c3d4e5f60718293a4b5c6d7e8f90123456789012',
		parents: ['d4e5f60718293a4b5c6d7e8f9012345678901234'],
		refs: ['feature/users'],
		subject: 'feat(users): read one user',
	},
	{
		author: 'You',
		date: at(19),
		hash: 'b2c3d4e5f60718293a4b5c6d7e8f901234567890',
		refs: ['origin/main'],
		subject: "Merge branch 'fix/health'",
		parents: [
			'e5f60718293a4b5c6d7e8f901234567890123456',
			'f60718293a4b5c6d7e8f90123456789012345678',
		],
	},
	{
		author: 'Ana',
		date: at(18),
		hash: 'f60718293a4b5c6d7e8f90123456789012345678',
		parents: ['d4e5f60718293a4b5c6d7e8f9012345678901234'],
		refs: [],
		subject: 'fix(health): answer before the database is up',
	},
	{
		author: 'You',
		date: at(17),
		hash: 'e5f60718293a4b5c6d7e8f901234567890123456',
		parents: ['d4e5f60718293a4b5c6d7e8f9012345678901234'],
		refs: [],
		subject: 'docs: how to run it',
	},
	{
		author: 'You',
		date: at(16),
		hash: 'd4e5f60718293a4b5c6d7e8f9012345678901234',
		parents: [],
		refs: ['tag: v0.1.0'],
		subject: 'chore: start the service',
	},
];

const file = (
	path: string,
	staged: GitFile['staged'],
	unstaged: GitFile['unstaged'],
): GitFile => ({
	conflict: false,
	conflictKind: null,
	originalPath: null,
	path,
	staged,
	unstaged,
});

/** A file of the preview, in its last commit, in what is staged and in the folder. */
interface Texts {
	file: string | null;
	head: string | null;
	index: string | null;
}

/** What tells a text from others: enough for a page. */
const idOf = (text: string | null) =>
	text === null
		? null
		: [...text]
				.reduce(
					(sum, letter) => (sum * 31 + letter.codePointAt(0)!) | 0,
					7,
				)
				.toString(16);

const stateOf = (before: string | null, after: string | null) =>
	before === after
		? null
		: before === null
			? 'added'
			: after === null
				? 'deleted'
				: 'modified';

/** The entries of a record, without some of them. */
const without = <Value>(record: Record<string, Value>, keys: string[]) =>
	Object.fromEntries(
		Object.entries(record).filter(([key]) => !keys.includes(key)),
	);

const lines = (text: string | null) =>
	text ? text.replace(/\n$/u, '').split('\n') : [];

const handlers = new Set<(change: FolderChange) => void>();

/** Tells the page that something changed in the folder of the preview. */
export const tellDemoChange = () => {
	for (const handler of handlers) handler({ files: true, root: ROOT });
};

/**
 * The git of a plain browser: a repository that only exists in the page, enough to
 * try the panel on.
 *
 * @returns the bridge
 */
export const createDemoGit = (): GitBridge => {
	let texts: Record<string, Texts> = {
		'notes/todo.txt': { file: TODO, head: null, index: null },
		'src/api/routes.ts': { file: DEMO_ROUTES, head: BEFORE, index: BEFORE },
		'src/api/users.ts': { file: USERS_BASE, head: null, index: USERS_BASE },
		'README.md': {
			file: README_AFTER,
			head: README_BEFORE,
			index: README_BEFORE,
		},
	};
	let conflicts: Record<string, GitFile['conflictKind']> = {};
	const fileOf = ([path, { file: now, head, index }]: [
		string,
		Texts,
	]): GitFile[] => {
		const conflict = conflicts[path];

		if (conflict)
			return [
				{
					...file(path, null, 'modified'),
					conflict: true,
					conflictKind: conflict,
				},
			];

		const staged = stateOf(head, index);
		const unstaged =
			index === null && now !== null ? 'untracked' : stateOf(index, now);

		return staged || unstaged ? [file(path, staged, unstaged)] : [];
	};
	const change = (
		paths: string[],
		make: (held: Texts) => Texts,
		isAll = paths.length === 0,
	) => {
		texts = Object.fromEntries(
			Object.entries(texts).map(([path, held]) => [
				path,
				isAll || paths.includes(path) ? make(held) : held,
			]),
		);
	};
	const branch = (
		name: string,
		changes: Partial<GitBranch> = {},
	): GitBranch => ({
		ahead: 0,
		behind: 0,
		current: false,
		date: at(16),
		gone: false,
		name,
		remote: false,
		subject: 'chore: start the service',
		upstream: null,
		...changes,
	});
	let branches: GitBranch[] = [
		branch('main', {
			ahead: 1,
			current: true,
			date: at(21),
			subject: 'feat(api): list the sessions',
			upstream: 'origin/main',
		}),
		branch('feature/users', {
			date: at(20),
			subject: 'feat(users): read one user',
		}),
		branch('fix/health', {
			date: at(18),
			gone: true,
			subject: 'fix(health): answer before the database is up',
			upstream: 'origin/fix/health',
		}),
		branch('origin/main', { date: at(19), remote: true }),
		branch('origin/release/1.0', { remote: true }),
	];
	let ahead = 1;
	let commits = 0;
	let stashed: Array<{ message: string; texts: Record<string, Texts> }> = [];
	let operation: GitStatus['operation'] = null;

	/** The name a file has in the repository, from the whole one. */
	const innerOf = (path: string) => {
		const whole = path.replaceAll('\\', '/');

		return Object.keys(texts).find(
			(inner) => whole === inner || whole.endsWith(`/${inner}`),
		);
	};

	const status = (): GitStatus => ({
		ahead,
		behind: 0,
		branch: branches.find(({ current }) => current)?.name ?? null,
		detached: false,
		head: commits === 0 ? GRAPH[0].hash : `demo${commits}`,
		operation,
		root: ROOT,
		untrusted: [],
		upstream: branches.find(({ current }) => current)?.upstream ?? null,
		files: Object.entries(texts)
			.flatMap(fileOf)
			.toSorted(
				(one, other) => Number(other.conflict) - Number(one.conflict),
			),
	});
	const done = () => Promise.resolve();
	const unstash = (index: number) => {
		texts = stashed[index]?.texts ?? texts;
	};
	const worktrees: Worktree[] = [
		{
			branch: 'main',
			isCurrent: true,
			isGone: false,
			isMain: true,
			path: ROOT,
		},
	];
	/** Makes a branch, and goes to it. */
	const make = (name: string) => {
		branches = [
			...branches.map((other) => ({ ...other, current: false })),
			branch(name, { current: true, date: at(21) }),
		];
	};
	/** Does what the core does with an action, as far as the page can show it. */
	const act = (action: GitAction) => {
		switch (action.kind) {
			case 'abort':
			case 'continue':
			case 'skip': {
				texts = without(texts, Object.keys(conflicts));
				conflicts = {};
				operation = null;
				break;
			}
			case 'branch': {
				make(action.name);
				break;
			}
			case 'delete': {
				if (action.name === 'feature/users')
					throw new Error(
						"error: the branch 'feature/users' is not fully merged",
					);

				branches = branches.filter(({ name }) => name !== action.name);
				break;
			}
			case 'merge': {
				if (action.name !== 'feature/users') break;

				// this one stops, so that a conflict can be tried
				operation = 'merge';
				conflicts = { 'src/api/users.ts': 'bothModified' };
				texts = {
					...texts,
					'src/api/users.ts': {
						file: MARKED,
						head: USERS_OURS,
						index: USERS_OURS,
					},
				};
				throw new Error('CONFLICT (content): src/api/users.ts');
			}
			case 'rebase': {
				if (action.name !== 'feature/users') break;

				// and this one, on a file one of them took away
				operation = 'rebase';
				conflicts = { 'src/api/legacy.ts': 'deletedByUs' };
				texts = {
					...texts,
					'src/api/legacy.ts': {
						file: USERS_BASE,
						head: null,
						index: null,
					},
				};
				throw new Error('CONFLICT (modify/delete): src/api/legacy.ts');
			}
			case 'rename': {
				branches = branches.map((other) =>
					other.name === action.from
						? { ...other, name: action.to }
						: other,
				);
				break;
			}
			case 'stashApply': {
				unstash(action.index);
				break;
			}
			case 'stashDrop': {
				stashed = stashed.toSpliced(action.index, 1);
				break;
			}
			case 'stashPop': {
				unstash(action.index);
				stashed = stashed.toSpliced(action.index, 1);
				break;
			}
			default: {
				break;
			}
		}
	};

	return {
		branches: () => Promise.resolve(structuredClone(branches)),
		// a folder picked in the preview is a repository of its own
		status: (dir) =>
			Promise.resolve({
				...status(),
				...(dir === 'C:/projects/picked' && { root: dir }),
			}),
		watch: (dir) => Promise.resolve(dir && ROOT),
		worktrees: () => Promise.resolve([...worktrees]),
		act: async (_dir, action) => {
			await done();
			act(action);
		},
		addWorktree: (_dir, name) => {
			const path = `${ROOT}.worktrees/${name.replaceAll('/', '-')}`;

			if (worktrees.some((worktree) => worktree.path === path))
				return Promise.reject(new Error(`${path} is there already`));

			worktrees.push({
				branch: name,
				isCurrent: false,
				isGone: false,
				isMain: false,
				path,
			});

			return Promise.resolve(path);
		},
		base: (path) => {
			const whole = path.replaceAll('\\', '/');
			const known = Object.keys(texts).find(
				(inner) => whole === inner || whole.endsWith(`/${inner}`),
			);

			return Promise.resolve(
				known === undefined ? null : (texts[known]?.index ?? ''),
			);
		},
		stageBase: (path, base, text) => {
			const whole = path.replaceAll('\\', '/');
			const known = Object.keys(texts).find(
				(inner) => whole === inner || whole.endsWith(`/${inner}`),
			);
			const held = known === undefined ? undefined : texts[known];

			if (!known || !held || (held.index ?? '') !== base)
				return Promise.resolve(false);

			texts = { ...texts, [known]: { ...held, index: text } };
			tellDemoChange();

			return Promise.resolve(true);
		},
		cancel: () => Promise.resolve(),
		blame: (path, at) => {
			const known = innerOf(path);
			const held = known === undefined ? undefined : texts[known];

			// in a commit, all of it is of that one and the one before
			return Promise.resolve({
				dir: ROOT,
				path: known ?? '',
				parts: lines((at ? held?.head : held?.file) ?? null).map(
					(_line, index) => {
						const place = Math.floor(index / 2) % 3;
						const commit = GRAPH[place + (at ? 1 : 0)];

						return {
							author: commit.author,
							count: 1,
							hash: !at && index % 7 === 6 ? null : commit.hash,
							line: index + 1,
							path: known ?? '',
							previous: at ? null : GRAPH[place + 1].hash,
							previousPath: at ? null : (known ?? ''),
							subject: commit.subject,
							time: Date.parse(commit.date) / 1000,
						};
					},
				),
			});
		},
		textAt: (path) => {
			const known = innerOf(path);

			return Promise.resolve(
				known === undefined ? null : (texts[known]?.head ?? null),
			);
		},
		commit: (_dir, message) => {
			if (!message.trim())
				return Promise.reject(new Error('a commit needs a message'));

			change([], (held) => ({ ...held, head: held.index }));
			ahead += 1;

			return Promise.resolve(`demo${++commits}`);
		},
		commitFiles: () =>
			Promise.resolve([
				{ path: 'src/api/routes.ts', state: 'modified' },
				{ path: 'src/api/users.ts', state: 'added' },
			]),
		commitMessage: () =>
			new Promise((resolve) => {
				setTimeout(
					() => resolve('feat(api) ✨: read a user by its id'),
					400,
				);
			}),
		conflict: (_dir, path) => {
			const kind = conflicts[path];

			if (!kind)
				return Promise.reject(new Error(`${path} is not in conflict`));

			const isGone = kind === 'deletedByUs';

			return Promise.resolve({
				currentId: idOf(texts[path].file),
				base: USERS_BASE,
				current: texts[path].file,
				kind,
				operation,
				path,
				whole: null,
				ours: {
					detail: '',
					name: 'main',
					text: isGone ? null : USERS_OURS,
				},
				theirs: {
					detail: 'feat(users): read one user',
					name: 'feature/users',
					text: isGone ? USERS_BASE : USERS_THEIRS,
				},
			});
		},
		counts: () =>
			Promise.resolve(
				Object.entries(texts).flatMap(([path, held]) =>
					(
						[
							[true, held.head, held.index],
							[false, held.index, held.file],
						] as const
					).flatMap(([staged, before, after]) => {
						if (before === after) return [];

						const old = lines(before);
						const now = lines(after);

						return [
							{
								path,
								staged,
								added: now.filter((line) => !old.includes(line))
									.length,
								removed: old.filter(
									(line) => !now.includes(line),
								).length,
							},
						];
					}),
				),
			),
		createBranch: (_dir, name) => {
			make(name);

			return done();
		},
		discard: (_dir, paths) => {
			change(paths, (held) => ({ ...held, file: held.index }), false);

			return done();
		},
		fileLog: (_dir, path, limit, skip = 0) =>
			Promise.resolve(
				GRAPH.slice(0, 3)
					.slice(skip, skip + limit)
					.map(({ author, date, hash, subject }) => ({
						author,
						date,
						hash,
						originalPath: null,
						path,
						subject,
					})),
			),
		commitSummary: (_dir, hash) => {
			const found =
				GRAPH.find((commit) => commit.hash.startsWith(hash)) ??
				GRAPH[0];

			return Promise.resolve({
				author: found.author,
				date: found.date,
				deletions: 33,
				files: 52,
				hash: found.hash,
				insertions: 8495,
				message: `${found.subject}\n\nIt says why in its body.\nAnd goes on in another line.`,
				refs: found.refs,
			});
		},
		graph: (_dir, limit, skip = 0) =>
			Promise.resolve(GRAPH.slice(skip, skip + limit)),
		log: (_dir, limit, skip = 0) =>
			Promise.resolve(
				[
					{
						author: 'You',
						date: '2026-12-21T10:00:00Z',
						hash: 'a1b2c3d',
						subject: 'feat(api): list the sessions',
					},
				].slice(skip, skip + limit),
			),
		// both sides, as a tool would leave them
		mergeProposal: (_dir, _path, _provider, { ours, theirs }) =>
			new Promise((resolve) => {
				setTimeout(
					() =>
						resolve(
							`${ours}\n// and what the other side wanted\n${theirs}`,
						),
					400,
				);
			}),
		message: (_dir, hash) =>
			Promise.resolve(
				`${GRAPH.find((commit) => commit.hash === hash)?.subject ?? GRAPH[0].subject}\n\nIt says why in its body.`,
			),
		onChanged: (handler) => {
			handlers.add(handler);

			return Promise.resolve(() => {
				handlers.delete(handler);
			});
		},
		push: () => {
			ahead = 0;
			// one that followed none is published
			branches = branches.map((other) =>
				other.current
					? {
							...other,
							ahead: 0,
							upstream: other.upstream ?? `origin/${other.name}`,
						}
					: other,
			);

			return done();
		},
		removeWorktree: (_dir, path) => {
			worktrees.splice(
				worktrees.findIndex((worktree) => worktree.path === path),
				1,
			);

			return Promise.resolve();
		},
		resolve: (_dir, path, resolution) => {
			const held = texts[path];

			if (
				resolution.kind === 'text' &&
				resolution.expected !== idOf(held.file)
			)
				return Promise.resolve(false);

			const text =
				resolution.kind === 'text'
					? resolution.text
					: resolution.kind === 'delete'
						? null
						: resolution.kind === 'ours'
							? held.head
							: USERS_THEIRS;

			texts = { ...texts, [path]: { ...held, file: text, index: text } };
			conflicts = without(conflicts, [path]);
			tellDemoChange();

			return Promise.resolve(true);
		},
		stage: (_dir, paths) => {
			change(paths, (held) => ({ ...held, index: held.file }));
			// staging one that clashed is saying it is settled
			conflicts = without(conflicts, paths);

			return done();
		},
		stash: (_dir, message) => {
			stashed = [
				{ message: `On main: ${message ?? 'WIP'}`, texts },
				...stashed,
			];
			change([], (held) => ({
				file: held.head,
				head: held.head,
				index: held.head,
			}));

			return done();
		},
		stashes: () =>
			Promise.resolve(
				stashed.map(({ message }, index) => ({ index, message })),
			),
		stashFiles: (_dir, index) =>
			Promise.resolve([
				GRAPH[1].hash,
				Object.entries(stashed[index]?.texts ?? {}).flatMap(
					([path, held]) => {
						const state = stateOf(held.head, held.file);

						return state ? [{ path, state }] : [];
					},
				),
			]),
		switchBranch: (_dir, name) => {
			branches = branches.map((other) => ({
				...other,
				current: other.name === name,
			}));

			return done();
		},
		unstage: (_dir, paths) => {
			change(paths, (held) => ({ ...held, index: held.head }));

			return done();
		},
		versions: (_dir, path, source) => {
			const held = texts[path];
			const isOfCommit = source !== 'staged' && source !== 'unstaged';
			// a commit of the preview says the same of every file; one that is new has
			// nothing before it
			const [original, modified] = isOfCommit
				? [/users\.ts$/u.test(path) ? null : BEFORE, DEMO_ROUTES]
				: source === 'staged'
					? [held?.head ?? null, held?.index ?? null]
					: [held?.index ?? null, held?.file ?? null];

			return Promise.resolve({
				modifiedId: idOf(modified),
				originalId: idOf(original),
				binary: false,
				modified: modified ?? '',
				original: original ?? '',
				truncated: false,
				whole: null,
			});
		},
		writePart: ({ expected, path, target, text }) => {
			const held = texts[path];

			if (!held || idOf(held[target]) !== expected)
				return Promise.resolve(null);

			texts = { ...texts, [path]: { ...held, [target]: text } };
			tellDemoChange();

			return Promise.resolve(idOf(text));
		},
	};
};
