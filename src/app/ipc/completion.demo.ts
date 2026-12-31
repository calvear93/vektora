/* What a line can go on with, made up for the preview of the app in a browser. */
import { type CompletionOffer, type Ipc } from './ipc.model.ts';

const plain = (values: string): CompletionOffer[] =>
	values.split(' ').map((value) => ({ value }));

const SOURCES: Readonly<Record<string, readonly CompletionOffer[]>> = {
	'basic:files': [
		{ kind: 'folder', value: 'docs' },
		{ kind: 'folder', value: 'src' },
		{ kind: 'folder', value: 'two words' },
		{ kind: 'file', value: 'main.py' },
		{ kind: 'file', value: 'README.md' },
	],
	'basic:folders': [
		{ kind: 'folder', value: 'docs' },
		{ kind: 'folder', value: 'src' },
		{ kind: 'folder', value: 'two words' },
	],
	'basic:programs': plain('git gh npm pnpm python pip node powercfg'),
	'basic:variables': plain('HOME PATH TEMP USERPROFILE'),
	'git:branches': [
		{ at: '2026-01-02T10:00:00Z', kind: 'current', note: 'feat(api): list the sessions', value: 'main' },
		{ at: '2026-01-01T10:00:00Z', kind: 'local', note: 'feat(users): read a user', value: 'feature/users' },
		{ at: '2025-12-30T10:00:00Z', kind: 'remote', note: 'chore: 1.4', value: 'origin/release-1.4' },
	],
	'git:changed': [
		{ kind: 'modified', value: 'src/routes.ts' },
		{ kind: 'untracked', value: 'src/users.ts' },
	],
	'packages:scripts': [
		{ note: 'vite --port 1420', value: 'dev' },
		{ note: 'vitest run', value: 'test' },
		{ note: 'eslint src', value: 'lint' },
	],
};

/** What is in the folders of the preview, by their name. */
const INSIDE: Readonly<Record<string, readonly CompletionOffer[]>> = {
	docs: [{ kind: 'file', value: 'guide.md' }],
	src: [
		{ kind: 'folder', value: 'routes' },
		{ kind: 'file', value: 'main.ts' },
		{ kind: 'file', value: 'users.ts' },
	],
};

/** What a source has, inside the folder that is written already. */
const offersOf = (source: string, word: string) => {
	const all = SOURCES[source] ?? [];
	const folder = /^.*[/\\]/u.exec(word)?.[0];

	if (!folder || !/^basic:(?:files|folders)$/u.test(source)) return all;

	const name = folder.split(/[/\\]/u).at(-2) ?? '';

	return (/^\.{0,2}$/u.test(name) ? all : (INSIDE[name] ?? []))
		.filter(({ kind }) => source === 'basic:files' || kind === 'folder')
		.map((one) => ({ ...one, value: `${folder}${one.value}` }));
};

/**
 * The completions of the preview: the lines that are run are kept while it is open.
 *
 * @returns that part of the core
 */
export const createDemoCompletion = (): Pick<
	Ipc,
	| 'completeForget'
	| 'completeInstalled'
	| 'completeKept'
	| 'completeLine'
	| 'completeOwn'
	| 'completeOwnFolder'
	| 'completeRemember'
> => {
	let lines: CompletionOffer[] = [];

	return {
		completeForget: () => {
			lines = [];

			return Promise.resolve();
		},
		completeInstalled: (names) =>
			Promise.resolve(
				names.filter((name) =>
					/^(?:claude|docker|gh|git|node|npm|pip|pnpm|python|ssh|winget)$/u.test(
						name,
					),
				),
			),
		completeKept: () => Promise.resolve(lines.length),
		completeLine: (_id, { sources, word }) =>
			new Promise((resolve) => {
				// as the core, which looks for the programs that begin as the word does
				const isWanted = (source: string, { value }: CompletionOffer) =>
					source !== 'basic:programs' || value.startsWith(word[0]);

				setTimeout(
					() =>
						resolve(
							Object.fromEntries(
								sources.map((source) => [
									source,
									source === 'basic:past'
										? lines
										: offersOf(source, word).filter((one) =>
												isWanted(source, one),
											),
								]),
							),
						),
					15,
				);
			}),
		completeOwn: () =>
			Promise.resolve({
				broken: '{',
				deploy: JSON.stringify({
					description: 'Sends it',
					subcommands: [{ description: 'To test it', name: 'qa' }, 'prod'],
				}),
			}),
		completeOwnFolder: () => Promise.resolve('/config/completions'),
		completeRemember: (_id, line) => {
			lines = [
				{ at: String(Date.now()), note: '1', value: line.trimEnd() },
				...lines.filter(({ value }) => value !== line.trimEnd()),
			];

			return Promise.resolve();
		},
	};
};
