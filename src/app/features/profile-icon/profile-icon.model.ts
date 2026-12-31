import { type ShellProfile } from '../../ipc/ipc.model.ts';

/** The programs the app has a drawing for. */
export const PROGRAMS = [
	'pwsh',
	'powershell',
	'cmd',
	'git-bash',
	'wsl',
	'ubuntu',
	'debian',
	'bash',
	'zsh',
	'fish',
	'nu',
	'python',
	'node',
	'bun',
	'deno',
	'ssh',
] as const;

export type Program = (typeof PROGRAMS)[number];

/** What of a profile tells its icon. */
export type IconSource = Pick<ShellProfile, 'args' | 'command'>;

/* the names of a program that are not the one of its drawing */
const NAMES: ReadonlyArray<readonly [Program, RegExp]> = [
	['pwsh', /^pwsh(?:-preview)?$/u],
	['powershell', /^powershell$/u],
	['ubuntu', /^ubuntu[\d.]*$/u],
	['debian', /^debian$/u],
	['python', /^(?:i?python[\d.]*w?|py)$/u],
	['node', /^node(?:js)?$/u],
	['nu', /^nu(?:shell)?$/u],
];

/**
 * The name of a program from its command: with no folder, no extension, no case.
 *
 * @param command - the command of a profile
 *
 * @returns its name
 */
const nameOf = (command: string) =>
	(command.trim().split(/[/\\]/u).at(-1) ?? '')
		.toLowerCase()
		.replace(/\.(?:bat|cmd|exe)$/u, '');

/**
 * The distribution a command of WSL asks for.
 *
 * @param args - its arguments
 *
 * @returns the name of the distribution; none when it asks for the default one
 */
const distributionOf = (args: readonly string[]) => {
	const at = args.findIndex(
		(arg) => arg === '-d' || arg === '--distribution',
	);

	return at === -1 ? '' : (args[at + 1] ?? '').toLowerCase();
};

/**
 * The program a profile runs, when the app has a drawing for it.
 *
 * @param profile - its command and its arguments
 *
 * @returns the program; none for one that is not known
 */
export const programOf = ({
	args,
	command,
}: IconSource): Program | undefined => {
	const name = nameOf(command);

	if (name === 'wsl') {
		const distribution = distributionOf(args);

		if (distribution.startsWith('ubuntu')) return 'ubuntu';

		return distribution.startsWith('debian') ? 'debian' : 'wsl';
	}
	// the bash of Git for Windows is told by where it is
	if (
		name === 'git-bash' ||
		(name === 'bash' && /[/\\]git[/\\]/iu.test(command))
	)
		return 'git-bash';

	return (
		NAMES.find(([, pattern]) => pattern.test(name))?.[0] ??
		PROGRAMS.find((program) => program === name)
	);
};
