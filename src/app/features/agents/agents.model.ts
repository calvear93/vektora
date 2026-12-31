import {
	type AgentShortcut,
	type AgentActivity,
	type CreationStrategy,
	type Harness,
	type HarnessCommand,
	type ProviderStatus,
} from '../../ipc/ipc.model.ts';
import { relativeTo } from '../files/files.model.ts';
import { inOrder } from '../sortable/sortable.model.ts';
import { type Pane } from '../workspace/tabs.model.ts';

/*
 * What the agents panel shows, worked out from the tabs and from what the core says.
 */

/**
 * What an agent is at: what it reports, `starting` before it has said anything,
 * `running` for a tool that does not say, `ended` once its process is gone.
 */
export type AgentStatus =
	AgentActivity | 'ended' | 'error' | 'running' | 'starting';

/**
 * What the agent of a pane is at.
 *
 * @param pane - a pane that runs an agent
 * @param activity - what each agent last reported, by id
 *
 * @returns its status
 */
export const agentStatus = (
	pane: Pane,
	activity: Readonly<Record<string, AgentActivity>>,
): AgentStatus => {
	// a process that ended badly failed; one the system gave no code for just ended
	if (pane.exitCode !== undefined) return pane.exitCode ? 'error' : 'ended';
	// Claude opened by hand tells it when it has the plugin of the app
	if (!pane.agent) return activity[pane.id] ?? 'running';
	if (!pane.agent.reportsState) return 'running';

	return activity[pane.agent.id] ?? 'starting';
};

/**
 * The next pane that wants the person, after the one they are in: asked again and
 * again, it goes through all of them.
 *
 * @param ids - the panes, in the order of their tabs
 * @param current - the one the person is in
 * @param wants - whether one wants them
 *
 * @returns its id; nothing when no other one does
 */
export const nextWaiting = (
	ids: readonly string[],
	current: string | undefined,
	wants: (id: string) => boolean,
) => {
	const at = current === undefined ? -1 : ids.indexOf(current);

	return [...ids.slice(at + 1), ...ids.slice(0, Math.max(at, 0))].find(wants);
};

/**
 * How a file is named to an agent, for it to read it: from the folder it works in when
 * the file is there, with the lines when some are chosen.
 *
 * @param path - the whole path of the file
 * @param folder - the folder the agent works in
 * @param lines - the first and the last line that are chosen, from 1
 *
 * @returns the mention, with the space that ends it
 */
export const mentionOf = (
	path: string,
	folder: string | undefined,
	lines?: { from: number; to: number },
) => {
	const whole = path.replaceAll('\\', '/');
	const inner = relativeTo(folder ?? '', whole);
	const shown = folder && inner ? inner : whole;
	const named = /\s/u.test(shown) ? `"${shown}"` : shown;

	if (!lines) return `@${named} `;

	const { from, to } = lines;

	return to > from ? `@${named}#L${from}-${to} ` : `@${named}#L${from} `;
};

/** The tool agents run with: the only one, for now. */
export const CLAUDE = 'claude';

/**
 * The commands of a harness a provider can run.
 *
 * @param harness - the harness
 * @param providerId - the provider
 *
 * @returns its commands, the ways into the harness first
 */
export const commandsFor = (harness: Harness, providerId: string | undefined) =>
	harness.commands.filter((command) => command.provider === providerId);

/**
 * What a session starts from to run a command of a harness.
 *
 * @param command - the command
 * @param args - what the person wrote after it
 *
 * @returns the prompt
 */
export const commandPrompt = (command: HarnessCommand, args = '') =>
	`/${command.name} ${args.trim()}`.trim();

/**
 * Whether a way to create an agent makes a folder for it: one that starts in the new
 * folder, or fills it from a template.
 *
 * @param strategy - the strategy
 *
 * @returns whether the person is asked for a name and a place
 */
export const makesFolder = (strategy: CreationStrategy) =>
	strategy.cwd.includes('{newDir}') || strategy.template !== '';

/**
 * The harnesses that match what was typed, by name or by what they say they do.
 *
 * @param harnesses - the harnesses
 * @param search - what was typed
 *
 * @returns the ones that match; all of them for nothing typed
 */
export const searchHarnesses = (
	harnesses: readonly Harness[],
	search: string,
) => {
	const words = search.toLowerCase().split(/\s+/u).filter(Boolean);

	return harnesses.filter((harness) => {
		const text = `${harness.name} ${harness.description}`.toLowerCase();

		return words.every((word) => text.includes(word));
	});
};

/**
 * The harnesses in the order they are offered everywhere: the pinned ones, as the
 * person put them; then the ones used last; then the others, as they come.
 *
 * @param harnesses - the harnesses found
 * @param pinned - the ids of the pinned ones, in order
 * @param recent - the ids of the ones used, the last one first
 *
 * @returns the harnesses in order
 */
export const orderHarnesses = <T extends { id: string }>(
	harnesses: readonly T[],
	pinned: readonly string[],
	recent: readonly string[],
) =>
	inOrder(harnesses, [
		...pinned,
		...recent.filter((id) => !pinned.includes(id)),
	]);

/**
 * The icon a harness is told by, in the lists and in the tabs of its agents.
 *
 * @param harness - the harness
 *
 * @returns the name of the icon; nothing when its avatar tells it
 */
export const harnessIcon = (
	harness: Pick<Harness, 'icon' | 'mark'> | undefined,
) => (harness?.mark === 'avatar' ? undefined : harness?.icon || undefined);

/** What the person can change of a harness, for themselves. */
export interface HarnessLook {
	avatar: string;
	color: string;
	description: string;
	icon: string;
	/** Which of the two tells it: `icon` or `avatar`. */
	mark: string;
	name: string;
	/** The buttons in the bar of its agents. */
	shortcuts?: AgentShortcut[];
}

/** What the person can change of a harness that is a text, by its name in the settings. */
export const LOOK_KEYS = [
	'avatar',
	'color',
	'description',
	'icon',
	'mark',
	'name',
] as const satisfies ReadonlyArray<Exclude<keyof HarnessLook, 'shortcuts'>>;

/**
 * The settings with what the person changes of a harness. An empty value goes back
 * to what the harness says of itself; no shortcuts at all (`[]`) is a choice too.
 *
 * @param overrides - what is changed of each harness, by its path or its folder
 * @param id - the harness
 * @param change - what changes
 *
 * @returns what is changed of each harness
 */
export const withHarnessLook = (
	overrides: Readonly<Record<string, unknown>>,
	id: string,
	change: Partial<HarnessLook>,
): Record<string, unknown> => {
	// the settings may name a harness by its folder alone: its path goes before it
	const folder = id.split('/').at(-1)!;
	const own = { ...((overrides[id] ?? overrides[folder]) as object) };
	const next = Object.fromEntries(
		Object.entries({ ...own, ...change }).filter(
			([key, value]) =>
				!(key in change) || (value !== '' && value !== undefined),
		),
	);
	const { [id]: _, ...others } = overrides;

	// with nothing left to say of it, it is not listed; unless its folder is, which
	// would speak for it again
	return Object.keys(next).length === 0 && !(folder in others)
		? others
		: { ...others, [id]: next };
};
