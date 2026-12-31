import {
	type AgentShortcut,
	type Config,
	type FolderLook,
	type Harness,
} from '../../ipc/ipc.model.ts';
import { entryMode } from '../claude/access.model.ts';
import { localFolder } from '../terminal/cwd.model.ts';
import { folderKey, ownLook } from '../workspace/folder-look.model.ts';
import { keyOfFolder, startOfFolder } from '../workspace/folder-start.model.ts';
import { namingPane, type Pane, type Tab } from '../workspace/tabs.model.ts';
import { type SessionPick } from './tab-config.store.ts';

/** All that can be set of a route, or of an agent; what is empty is not said. */
export interface TabValues {
	account: string;
	avatar: string;
	color: string;
	description: string;
	effort: string;
	icon: string;
	/** Which of the two is shown: `icon` or `avatar`. */
	mark: string;
	mode: string;
	model: string;
	name: string;
	shell: string;
	shortcuts: readonly AgentShortcut[];
}

export type TabValue = keyof TabValues;

/** What tells a tab. */
export const LOOK_VALUES = [
	'avatar',
	'color',
	'icon',
	'mark',
	'name',
] as const satisfies readonly TabValue[];

/** What an agent is said to be besides. */
export const HARNESS_VALUES = [
	...LOOK_VALUES,
	'description',
	'shortcuts',
] as const satisfies readonly TabValue[];

/** What is opened in the folder starts with. */
export const START_VALUES = [
	'account',
	'effort',
	'model',
	'shell',
] as const satisfies readonly TabValue[];

/** What a session that is open can be told. */
export const SESSION_VALUES = [
	'effort',
	'mode',
	'model',
] as const satisfies readonly TabValue[];

/** What a tab that is open shows no sign of: it is for the next ones. */
const LATER = new Set<TabValue>([
	'account',
	'description',
	'shell',
	'shortcuts',
]);

/**
 * Some of the values, by their names.
 *
 * @param values - the values
 * @param names - which ones
 *
 * @returns the ones of them there are
 */
export const only = <Name extends TabValue>(
	values: Partial<TabValues>,
	names: readonly Name[],
): Partial<Pick<TabValues, Name>> =>
	Object.fromEntries(
		names.flatMap((name) => (name in values ? [[name, values[name]]] : [])),
	) as Partial<Pick<TabValues, Name>>;

/**
 * The harness a folder is the one of: that folder, and none inside it.
 *
 * @param harnesses - the harnesses
 * @param path - the folder
 *
 * @returns the harness; nothing when it is a folder like any other
 */
const harnessAt = (
	harnesses: readonly Harness[] | null,
	path: string | undefined,
) =>
	path
		? harnesses?.find((one) => folderKey(one.path) === folderKey(path))
		: undefined;

/**
 * The folder a pane is set by: the one of its harness, or the one an agent was opened
 * in, wherever it goes later; the one a terminal is at now.
 *
 * @param pane - the pane
 * @param harnesses - the harnesses
 *
 * @returns the folder, and its harness when it is one; nothing with no local folder
 */
export const placeOf = (
	{ agent, cwd, launch }: Pick<Pane, 'agent' | 'cwd' | 'launch'>,
	harnesses: readonly Harness[] | null,
): { path: string; harness?: Harness } | undefined => {
	const folder = localFolder(agent ? launch.cwd : (cwd ?? launch.cwd));
	const harness =
		harnesses?.find(({ id }) => id === agent?.harnessId) ??
		harnessAt(harnesses, folder);
	const path = harness?.path ?? folder;

	return path ? { harness, path } : undefined;
};

/**
 * What a tab has of its own, over what is kept of its folder.
 *
 * @param tab - the tab
 * @param isAgent - whether its folder is a harness, which already tells its tabs
 * @param pick - what was chosen for its session
 *
 * @returns the values that are of the tab
 */
export const tabValues = (
	{ avatar, color, icon, name }: Partial<Tab>,
	isAgent: boolean,
	pick: SessionPick = {},
): Partial<TabValues> => ({
	...(isAgent
		? {
				...(name && { name }),
				...(color && { color }),
				...(avatar
					? { avatar: avatar === 'auto' ? '' : avatar, mark: 'avatar' }
					: icon && { icon, mark: 'icon' }),
			}
		: {
				avatar: avatar ?? '',
				color: color ?? '',
				icon: icon ?? '',
				mark: avatar ? 'avatar' : 'icon',
				name: name ?? '',
			}),
	...only(pick, SESSION_VALUES),
});

/**
 * What is kept of a folder, or of the harness it is.
 *
 * @param config - the settings
 * @param path - the folder
 * @param harness - its harness, when it is one
 *
 * @returns the values it has now
 */
export const keptValues = (
	{ agents, folderLooks }: Pick<Config, 'agents' | 'folderLooks'>,
	path: string,
	harness?: Harness,
): TabValues => {
	const { account, effort, model, shell } = startOfFolder(
		agents.starts,
		path,
	);
	const look: Partial<FolderLook> = ownLook(folderLooks, path) ?? {};
	const mode =
		entryMode(agents.access[keyOfFolder(agents.access, path) ?? '']?.mode) ??
		'';

	return {
		account,
		effort,
		mode,
		model,
		shell,
		...(harness
			? {
					avatar: harness.avatar,
					color: harness.color,
					description: harness.description,
					icon: harness.icon,
					mark: harness.mark,
					name: harness.name,
					shortcuts: harness.shortcuts,
					// a look kept for its folder goes before the one of the harness
					...tabValues(look as Partial<Tab>, true),
				}
			: {
					avatar: look.avatar ?? '',
					color: look.color ?? '',
					description: '',
					icon: look.icon ?? '',
					mark: look.avatar ? 'avatar' : 'icon',
					name: look.name ?? '',
					shortcuts: [],
				}),
	};
};

const isSame = (one: unknown, other: unknown) =>
	JSON.stringify(one) === JSON.stringify(other);

/**
 * What was changed and is not what is kept.
 *
 * @param draft - what was changed
 * @param kept - what is kept
 *
 * @returns the values that differ
 */
export const changedValues = (
	draft: Partial<TabValues>,
	kept: TabValues,
): Partial<TabValues> =>
	only(
		draft,
		(Object.keys(draft) as TabValue[]).filter(
			(name) => !isSame(draft[name], kept[name]),
		),
	);

/** Whether some of what was changed is only for what is opened from now on. */
export const hasLater = (values: Partial<TabValues>) =>
	(Object.keys(values) as TabValue[]).some((name) => LATER.has(name));

/**
 * The look as a tab takes it. The avatar of a route shows only when it was chosen; the
 * automatic one has a name of its own.
 *
 * @param look - the values of the look
 *
 * @returns what tells the tab
 */
export const lookOfValues = ({
	avatar,
	color,
	icon,
	mark,
	name,
}: Pick<TabValues, (typeof LOOK_VALUES)[number]>) => ({
	avatar: mark === 'avatar' ? avatar || 'auto' : undefined,
	color: (color || undefined) as Tab['color'],
	icon: icon || undefined,
	name: name || undefined,
});

/**
 * The pane a window of a tab is about.
 *
 * @param tab - the tab
 * @param paneId - the one it was asked from
 *
 * @returns that one, or the one that names the tab
 */
export const paneOf = (tab: Tab, paneId?: string): Pane =>
	tab.panes.find(({ id }) => id === paneId) ?? namingPane(tab);
