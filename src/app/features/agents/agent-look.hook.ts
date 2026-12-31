import { type Atom, atom, useAtomValue } from 'jotai';
import { useMemo } from 'react';
import { configOf } from '../../store/config.store.ts';
import { type Harness } from '../../ipc/ipc.model.ts';
import {
	namingPane,
	type Pane,
	showsClaude,
	type Tab,
} from '../workspace/tabs.model.ts';
import { workspaceAtom } from '../workspace/workspace.store.ts';
import { type AgentStatus, agentStatus, harnessIcon } from './agents.model.ts';
import {
	agentActivityAtom,
	agentDetailAtom,
	tellingPanesAtom,
	agentWorkersAtom,
	claudePanesAtom,
	harnessesAtom,
} from './agents.store.ts';
import {
	type AvatarGesture,
	type Figure,
	gestureAtWork,
	isFigure,
	lookOf,
} from './avatar/avatar.model.ts';

/** How an agent is shown: its avatar, and what it is doing. */
export interface AgentLook {
	figure: Figure;
	status: AgentStatus;
	gesture?: AvatarGesture;
	/** There is no agent: the avatar is only the face of its tab. */
	isResting?: boolean;
}

/**
 * What a store of the agents says of one of them: what another one does draws nothing.
 *
 * @param all - the store, by the id of the agent
 * @param id - the agent
 *
 * @returns what it says of that agent
 */
const useOfAgent = <Value>(
	all: Atom<Readonly<Record<string, Value>>>,
	id: string,
): Value | undefined =>
	useAtomValue(useMemo(() => atom((get) => get(all)[id]), [all, id]));

const plainPath = (path: string) =>
	path.replaceAll('\\', '/').replace(/\/$/u, '').toLowerCase();

/**
 * The harness a folder is of: the nearest one that holds it.
 *
 * @param harnesses - the harnesses
 * @param folder - the folder
 *
 * @returns the harness; nothing when the folder is in none
 */
export const harnessOfFolder = (
	harnesses: readonly Harness[] | null | undefined,
	folder: string | undefined,
) => {
	if (!folder) return undefined;

	const at = `${plainPath(folder)}/`;

	return harnesses
		?.filter(({ path }) => path && at.startsWith(`${plainPath(path)}/`))
		.toSorted((one, other) => other.path.length - one.path.length)[0];
};

/**
 * The harness of a pane: the one its agent was started from or, for one that was opened in a
 * folder (a talk that goes on, a task, a new harness) and for a terminal, the one that folder
 * is of.
 *
 * @param harnesses - the harnesses
 * @param pane - the pane
 *
 * @returns the harness; nothing when it is of none
 */
export const harnessOfPane = (
	harnesses: readonly Harness[] | null | undefined,
	pane: Pick<Pane, 'agent' | 'cwd' | 'launch'> | undefined,
) => {
	if (!pane) return undefined;

	const { agent, cwd, launch } = pane;

	return agent
		? (harnesses?.find(({ id }) => id === agent.harnessId) ??
				harnessOfFolder(harnesses, agent.harnessId) ??
				harnessOfFolder(harnesses, launch.cwd))
		: harnessOfFolder(harnesses, cwd ?? launch.cwd);
};

/**
 * How the agent of a pane is shown: the avatar given to its tab, the one its harness names
 * or the one its name tells, in the mood of what the agent says it is doing. A terminal where the
 * person opened Claude is shown as one too, while it is there: by the harness its folder is
 * of, and at rest when Claude does not tell the app what it does.
 *
 * @param pane - the pane
 * @param showsOpened - whether one the person opened is shown too; as the settings say of
 * the avatar over a terminal, when it is not said
 *
 * @returns its look; nothing when the pane runs no agent
 */
export const useAgentLook = (
	pane: Pane | undefined,
	showsOpened?: boolean,
): AgentLook | null => {
	const paneId = pane?.id ?? '';
	const id = pane?.agent?.id ?? paneId;
	const isOpened = useAtomValue(
		useMemo(
			() => atom((get) => get(claudePanesAtom).has(paneId)),
			[paneId],
		),
	);
	const isUsual =
		useAtomValue(configOf('agents'))?.agents.avatarInClaude !== false;
	const isShown = showsOpened ?? isUsual;
	const activity = useOfAgent(agentActivityAtom, id);
	const detail = useOfAgent(agentDetailAtom, id);
	const harnesses = useAtomValue(harnessesAtom);
	const chosen = useAtomValue(
		useMemo(
			() =>
				atom(
					(get) =>
						get(workspaceAtom).tabs.find(({ panes }) =>
							panes.some((one) => one.id === paneId),
						)?.avatar,
				),
			[paneId],
		),
	);
	const workers = useOfAgent(agentWorkersAtom, id);
	const tells = useAtomValue(tellingPanesAtom).has(id);

	if (!pane || (!pane.agent && !(isOpened && isShown))) return null;

	const status = agentStatus(pane, activity ? { [id]: activity } : {});
	const harness = harnessOfPane(harnesses, pane);

	return {
		status,
		// the agent of a step of a flow has the name of its step: that is its role. The
		// title of a terminal is what Claude is at: no role
		figure: lookOf(
			isFigure(chosen) ? chosen : harness?.avatar,
			`${pane.agent ? pane.title : ''} ${harness?.name ?? ''}`,
			Boolean(workers?.length),
		),
		gesture:
			status === 'working'
				? gestureAtWork(detail, {
						isLeading: Boolean(workers?.length),
						tells: Boolean(pane.agent) || tells,
					})
				: undefined,
	};
};

/**
 * An avatar the person chose for a tab, at rest: it is the face of the tab while there is
 * no agent in its terminal too.
 *
 * @param tab - the tab
 * @param pane - the pane of it that is told
 *
 * @returns its look; nothing when none was chosen by name
 */
export const restingLook = (
	tab: Pick<Tab, 'avatar'> | undefined,
	pane: Pane,
): AgentLook | null =>
	pane.kind === 'terminal' && isFigure(tab?.avatar)
		? { figure: tab.avatar, isResting: true, status: 'idle' }
		: null;

/**
 * The icon of the harness an agent is of, when that is what tells it and the tab has
 * nothing of its own.
 *
 * @param tab - the tab
 * @param pane - the pane of it that is told; the one that names it when not said
 *
 * @returns the name of the icon; nothing when something else tells the tab
 */
export const useTabHarnessIcon = (
	tab: Tab,
	pane: Pane = namingPane(tab),
): string | undefined => {
	const harnesses = useAtomValue(harnessesAtom);

	return pane.agent && !tab.icon && !tab.avatar
		? harnessIcon(harnessOfPane(harnesses, pane))
		: undefined;
};

/**
 * The avatar a tab is told by, wherever the tab is shown: the one chosen for it; the one
 * of an agent the app started, unless the tab or its harness is told by an icon; and the
 * one of a Claude the person opened in it, where the tab or the settings ask for it.
 *
 * @param tab - the tab
 * @param pane - the pane of it that is told; the one that names it when not said
 *
 * @returns its look; nothing when the tab is told by something else
 */
export const useTabAgentLook = (
	tab: Tab,
	pane: Pane = namingPane(tab),
): AgentLook | null => {
	const isUsual =
		useAtomValue(configOf('window'))?.window.claudeTabIcon === true;
	const look = useAgentLook(pane, showsClaude(tab, isUsual));

	const icon = useTabHarnessIcon(tab, pane);

	if (pane.agent && ((tab.icon && !tab.avatar) || icon)) return null;

	return look ?? restingLook(tab, pane);
};
