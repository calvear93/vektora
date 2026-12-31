import { type ProjectTask, type ShellProfile } from '../../ipc/ipc.model.ts';

/** The shells, by how each has a text with spaces written. */
type Quoting = 'cmd' | 'posix' | 'powershell';

const quotingOf = ({ command }: Pick<ShellProfile, 'command'>): Quoting => {
	const program = command.split(/[/\\]/u).at(-1)?.toLowerCase() ?? '';

	if (/^(?:powershell|pwsh)(?:\.exe)?$/u.test(program)) return 'powershell';

	return /^cmd(?:\.exe)?$/u.test(program) ? 'cmd' : 'posix';
};

/** What a shell takes as it is: a name, an option, a path. */
const PLAIN = /^[\w%+,\-./:=@\\]+$/u;

const quoted = (text: string, quoting: Quoting) => {
	// a backslash is a path for the shells of Windows, and joins letters in the others
	const isPlain =
		PLAIN.test(text) && !(quoting === 'posix' && text.includes('\\'));
	// PowerShell parts an option at its dot, a list at its comma, and takes a name after
	// `@` for one of its own
	const isParted = quoting === 'powershell' && /^@|^-.*[.:]|,/u.test(text);

	if (isPlain && !isParted) return text;

	if (quoting === 'cmd') return `"${text.replaceAll('"', '""')}"`;
	if (quoting === 'powershell') return `'${text.replaceAll("'", "''")}'`;

	const closed = text.replaceAll("'", String.raw`'\''`);

	return `'${closed}'`;
};

/**
 * The line a task is in a shell: its command as the project wrote it, and what it is
 * given, each kept whole.
 *
 * @param task - the task
 * @param shell - the shell it is written in
 *
 * @returns the line
 */
export const lineOf = (
	{ args, command }: Pick<ProjectTask, 'args' | 'command'>,
	shell: Pick<ShellProfile, 'command'>,
) => {
	const quoting = quotingOf(shell);

	return [command, ...args.map((arg) => quoted(arg, quoting))].join(' ');
};

const plain = (path: string) =>
	path.replaceAll('\\', '/').replace(/\/$/u, '').toLowerCase();

/**
 * Whether a folder is of a repository the person trusts: its tasks run with no question.
 *
 * @param folder - the folder of the project
 * @param trusted - the repositories the person trusts
 *
 * @returns whether it is in one of them
 */
export const isTrustedFolder = (folder: string, trusted: readonly string[]) => {
	const inside = `${plain(folder)}/`;

	return trusted.some((root) => inside.startsWith(`${plain(root)}/`));
};
