import { shellKind } from '../../drop/drop.model.ts';

/** The languages of a code that is run in a shell, and the kind of shell each asks for. */
const SHELLS: Readonly<Record<string, 'any' | 'cmd' | 'posix' | 'powershell'>> =
	{
		bash: 'posix',
		bat: 'cmd',
		batch: 'cmd',
		cmd: 'cmd',
		console: 'any',
		fish: 'posix',
		powershell: 'powershell',
		ps1: 'powershell',
		pwsh: 'powershell',
		sh: 'posix',
		shell: 'any',
		'shell-session': 'any',
		zsh: 'posix',
	};

const PROMPT = /^\s*(?:PS[^>]*>|[$>❯])\s+/u;

/** What no line is written with: it would be a key for the shell. */
// eslint-disable-next-line no-control-regex, regexp/no-control-character
const KEYS = /[\u0000-\u001f\u007f-\u009f]/u;

/**
 * What is typed to run a code Claude wrote.
 *
 * @param code - the code
 * @param language - what it says it is written in
 *
 * @returns its lines, each with its Enter; nothing for what is not of a shell
 */
export const typedToRun = (code: string, language: string) => {
	const kind = SHELLS[language.toLowerCase()];

	if (!kind) return undefined;

	const lines = code.replaceAll('\t', '    ').trimEnd().split(/\r?\n/u);
	// what is copied of a session has its prompts, and what each command answered
	const asked =
		kind === 'any' || kind === 'posix'
			? lines.filter((line) => PROMPT.test(line) && !/^\s*>/u.test(line))
			: [];
	const typed =
		asked.length > 0
			? asked.map((line) => line.replace(PROMPT, ''))
			: lines;

	return typed.some((line) => KEYS.test(line)) || !code.trim()
		? undefined
		: typed.map((line) => `${line}\r`).join('');
};

/**
 * The shell a code is run in: the usual one when it will do, or one of its kind.
 *
 * @param language - what the code says it is written in
 * @param shells - the ones there are
 * @param usual - the one of a new terminal
 *
 * @returns the shell
 */
export const shellFor = <Shell extends { command: string }>(
	language: string,
	shells: readonly Shell[],
	usual: Shell | undefined,
) => {
	const wanted = SHELLS[language.toLowerCase()];
	const isWanted = ({ command }: Shell) => {
		const kind = shellKind(command);

		return wanted === 'any' || kind === wanted;
	};

	return usual && isWanted(usual) ? usual : (shells.find(isWanted) ?? usual);
};
