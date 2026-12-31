import { type ClaudePlugin } from '../../ipc/ipc.model.ts';
import {
	type IconSource,
	programOf,
} from '../profile-icon/profile-icon.model.ts';

/** What the connection of Claude needs, in the order one leads to the next. */
export const LINK_CHECKS = [
	'found',
	'installed',
	'enabled',
	'ours',
	'current',
] as const;

export type LinkCheck = (typeof LINK_CHECKS)[number];

/**
 * How the connection is: with nothing wrong, with something to put right, with a plugin
 * the person never installed, or with a Claude newer than the last one seen working.
 */
export type LinkState = 'absent' | 'broken' | 'missing' | 'ready' | 'unproven';

const PASSES: Record<LinkCheck, (plugin: ClaudePlugin) => boolean> = {
	current: ({ isCurrent }) => isCurrent,
	enabled: ({ isEnabled }) => isEnabled,
	found: ({ isFound }) => isFound,
	installed: ({ isInstalled }) => isInstalled,
	ours: ({ isOurs }) => isOurs,
};

/**
 * What was looked at, up to the first thing that leaves the rest with no answer: a
 * Claude that is not here, or a plugin that is not in it.
 *
 * @param plugin - how the plugin is in Claude
 *
 * @returns each check, and whether it is as it should be
 */
export const linkChecks = (plugin: ClaudePlugin) => {
	const all = LINK_CHECKS.map((check) => ({
		check,
		isOk: PASSES[check](plugin),
	}));
	const stop = all.findIndex(
		({ check, isOk }) =>
			!isOk && (check === 'found' || check === 'installed'),
	);

	// what Claude would not say of its plugin is not known: only that it is here
	if (plugin.isFound && plugin.problem) return all.slice(0, 1);

	return stop === -1 ? all : all.slice(0, stop + 1);
};

/**
 * How the connection is.
 *
 * @param plugin - how the plugin is in Claude
 * @param proven - the version of Claude a session was last seen connected with
 *
 * @returns its state
 */
export const linkState = (plugin: ClaudePlugin, proven: string): LinkState => {
	if (!plugin.isFound) return 'missing';
	if (plugin.problem) return 'broken';
	if (!plugin.isInstalled) return 'absent';
	if (!plugin.isEnabled || !plugin.isOurs || !plugin.isCurrent)
		return 'broken';

	return proven && plugin.version && proven !== plugin.version
		? 'unproven'
		: 'ready';
};

/** How a shell is joined to the app, or why it is not. */
export type ShellLink =
	'elsewhere' | 'linked' | 'off' | 'own' | 'silent' | 'unsupported';

/** What PowerShell is told to run: it is not the app's to add to (`integration.rs`). */
const RUNS_SOMETHING =
	/^[-/](?:[cef]|command|commandwithargs|ec|enc|encodedcommand|file)$/iu;

/**
 * How the shell of a terminal is joined to the app: by the marks it sends, and with none
 * of them, by what it is.
 *
 * @param launch - what the terminal runs
 * @param told - what is known of it
 * @param told.isOn - whether the settings ask for it
 * @param told.tellsPrompt - whether it sent the mark of its prompt
 *
 * @returns whether it is, or why not
 */
export const shellLink = (
	launch: IconSource & { args: readonly string[] },
	{ isOn, tellsPrompt }: { isOn: boolean; tellsPrompt: boolean },
): ShellLink => {
	// a shell the person set up by themselves counts too
	if (tellsPrompt) return 'linked';

	const program = programOf(launch);
	const name =
		launch.command
			.split(/[/\\]/u)
			.at(-1)
			?.toLowerCase()
			.replace(/\.exe$/u, '') ?? '';

	if (
		program === 'wsl' ||
		program === 'ssh' ||
		program === 'ubuntu' ||
		program === 'debian'
	)
		return 'elsewhere';

	const isPowerShell = name === 'pwsh' || name === 'powershell';

	if (!isPowerShell && name !== 'bash') return 'unsupported';
	if (!isOn) return 'off';

	return isPowerShell && launch.args.some((arg) => RUNS_SOMETHING.test(arg))
		? 'own'
		: 'silent';
};
