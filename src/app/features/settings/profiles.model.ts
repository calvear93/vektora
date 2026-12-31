import { type Config, type ShellProfile } from '../../ipc/ipc.model.ts';
import { inOrder } from '../sortable/sortable.model.ts';
import { type Pane, type Tab } from '../workspace/tabs.model.ts';

/*
 * A shell profile as its form writes it: the arguments one per line, the variables of
 * the environment as `NAME=value` lines.
 */

/**
 * The arguments of a profile, from the lines of its form.
 *
 * @param text - one argument per line
 *
 * @returns the arguments, the empty lines left out
 */
export const parseArgs = (text: string) =>
	text
		.split('\n')
		.map((line) => line.trim())
		.filter(Boolean);

/**
 * The variables of the environment of a profile, from the lines of its form. A line
 * with no `=` or no name is left out; a value may hold `=` itself.
 *
 * @param text - one `NAME=value` per line
 *
 * @returns the variables
 */
export const parseEnv = (text: string) =>
	Object.fromEntries(
		text.split('\n').flatMap((line) => {
			const at = line.indexOf('=');
			const name = line.slice(0, at).trim();

			return at > 0 && name ? [[name, line.slice(at + 1).trim()]] : [];
		}),
	) as Record<string, string>;

/**
 * The variables of the environment as the lines of the form.
 *
 * @param env - the variables
 *
 * @returns one `NAME=value` per line
 */
export const formatEnv = (env: Record<string, string>) =>
	Object.entries(env)
		.map(([name, value]) => `${name}=${value}`)
		.join('\n');

/**
 * An id for a new profile, from its name, that no other profile has.
 *
 * @param label - the name of the profile
 * @param taken - the ids in use
 *
 * @returns the id
 */
export const profileId = (label: string, taken: readonly string[]) => {
	const base =
		label
			.normalize('NFD')
			.replaceAll(/\p{M}/gu, '')
			.toLowerCase()
			.replaceAll(/[^\da-z]+/gu, '-')
			.replaceAll(/^-|-$/gu, '') || 'profile';
	let id = base;

	for (let count = 2; taken.includes(id); count++) id = `${base}-${count}`;

	return id;
};

/**
 * The profiles with one saved: changed where it was, or added at the end.
 *
 * @param profiles - the profiles
 * @param profile - the one saved
 *
 * @returns the profiles with it
 */
export const saveProfile = (
	profiles: readonly ShellProfile[],
	profile: ShellProfile,
) =>
	profiles.some(({ id }) => id === profile.id)
		? profiles.map((other) => (other.id === profile.id ? profile : other))
		: [...profiles, profile];

/**
 * The settings with the profiles in another order. The profile new terminals open
 * with stays the one it was: with none chosen it is the first, which may change.
 *
 * @param config - the settings
 * @param order - the ids of the profiles, in order
 * @param defaultId - the profile new terminals open with now
 *
 * @returns the settings
 */
export const orderProfiles = <
	T extends Pick<Config, 'shellOrder' | 'shells' | 'terminal'>,
>(
	config: T,
	order: readonly string[],
	defaultId: string | undefined,
): T => ({
	...config,
	shellOrder: [...order],
	shells: inOrder(config.shells, order),
	terminal: {
		...config.terminal,
		defaultShell: defaultId ?? config.terminal.defaultShell,
	},
});

/**
 * The profile a terminal would be saved as: what it runs, in the folder it is in now,
 * with the name and the look of its tab. It has no id: it is a new profile, whatever
 * the one the terminal was opened from.
 *
 * @param tab - the tab of the terminal
 * @param pane - the terminal
 * @param shells - the profiles
 *
 * @returns the profile, as its form starts
 */
export const profileOfPane = (
	tab: Pick<Tab, 'color' | 'icon' | 'name'>,
	pane: Pick<Pane, 'cwd' | 'launch' | 'profileId' | 'title'>,
	shells: readonly ShellProfile[],
): ShellProfile => {
	const from = shells.find(({ id }) => id === pane.profileId);

	return {
		id: '',
		args: from?.args ?? pane.launch.args,
		color: tab.color ?? from?.color ?? '',
		command: from?.command ?? pane.launch.command,
		cwd: pane.cwd ?? pane.launch.cwd ?? from?.cwd ?? '',
		disabled: false,
		env: from?.env ?? pane.launch.env ?? {},
		icon: tab.icon ?? from?.icon ?? '',
		label: tab.name ?? pane.title,
	};
};
