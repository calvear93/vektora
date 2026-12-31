import { type RuntimeKind, type ShellRuntime } from '../../ipc/ipc.model.ts';
import {
	type IconSource,
	type Program,
	programOf,
} from '../profile-icon/profile-icon.model.ts';

/** What each one is called. */
export const RUNTIME_NAMES: Readonly<Record<RuntimeKind, string>> = {
	bun: 'Bun',
	deno: 'Deno',
	node: 'Node',
	python: 'Python',
};

/** The programs whose commands run somewhere else: inside WSL, or on another machine. */
const ELSEWHERE: ReadonlySet<Program | undefined> = new Set([
	'debian',
	'ssh',
	'ubuntu',
	'wsl',
]);

/** The shells of Windows that change the `PATH` of their own process. */
const TELLS_CHANGES: ReadonlySet<Program | undefined> = new Set([
	'cmd',
	'powershell',
	'pwsh',
]);

/**
 * Whether what a terminal runs its code with can be known from here.
 *
 * @param launch - what the terminal runs
 *
 * @returns false for one whose commands run somewhere else
 */
export const runsHere = (launch: IconSource) =>
	!ELSEWHERE.has(programOf(launch));

/**
 * Whether a change of version made in a terminal is seen.
 *
 * @param launch - what the terminal runs
 * @param runtime - what was found for it
 *
 * @returns false when only what it started with is known
 */
export const tellsChanges = (
	launch: IconSource,
	{ isInitial }: Pick<ShellRuntime, 'isInitial'>,
) => !isInitial && TELLS_CHANGES.has(programOf(launch));

/**
 * A version as it fits in the bar: its first two numbers.
 *
 * @param version - the whole version
 *
 * @returns the short one
 */
export const shortVersion = (version: string) =>
	version.split('.').slice(0, 2).join('.');

/**
 * Whether a version is the one a project asks for: as many of its numbers as were
 * written have to be the same.
 *
 * @param asked - what the project wrote: `22`, `v22.11`, `22.x`
 * @param version - the version there is
 *
 * @returns nothing when it cannot be told: a name (`lts/*`), or a range
 */
export const meetsVersion = (asked: string, version: string) => {
	const wanted = asked.replace(/^v/iu, '');

	if (!/^\d+(?:\.(?:\d+|x|\*)){0,2}$/iu.test(wanted)) return undefined;

	const parts = version.split(/[+\-.]/u);

	return wanted
		.split('.')
		.every(
			(part, index) =>
				/^[*x]$/iu.test(part) || Number(part) === Number(parts[index]),
		);
};

/**
 * Whether the Node of a terminal is not the one its project asks for.
 *
 * @param runtime - what was found for the terminal
 *
 * @returns true only when both are known, and are not the same
 */
export const isOtherNode = ({
	asked,
	programs,
}: Pick<ShellRuntime, 'asked' | 'programs'>) => {
	const version = programs.find(({ kind }) => kind === 'node')?.version;

	return Boolean(
		asked && version && meetsVersion(asked.text, version) === false,
	);
};
