import { errorWords } from '../../ipc/error-words.ts';
import { toast } from '#libs/ui-core';
import { atom, type Getter, type Setter } from 'jotai';
import {
	type Config,
	type AgentActivity,
	type AgentOpening,
	type AgentPanel,
	type AgentSession,
	type AgentState,
	type AgentWorker,
	type CreationRequest,
	type Harness,
	type HarnessRoot,
	type Panel,
	type ProviderStatus,
} from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import {
	configAtom,
	configSaved,
	updateConfigAtom,
} from '../../store/config.store.ts';
import { notePlaceAtom } from '../home/places.store.ts';
import {
	recentHarnessesAtom,
	rememberHarnessAtom,
} from '../home/recents.store.ts';
import { shift } from '../sortable/sortable.model.ts';
import {
	isTabColor,
	type NewPane,
	type TabColor,
} from '../workspace/tabs.model.ts';
import {
	agentInPlaceAtom,
	folderLookAtom,
	folderStartAtom,
	openPaneAtom,
	openTerminalAtom,
	workspaceAtom,
} from '../workspace/workspace.store.ts';
import {
	CLAUDE,
	type HarnessLook,
	orderHarnesses,
	withHarnessLook,
} from './agents.model.ts';
import {
	endedWorker,
	type EndedWorker,
	workersAfter,
} from './workers.model.ts';
import { type AgentJob, jobsAfter } from './jobs/jobs.model.ts';

/** The tools of the settings and whether each is installed; `null` until asked. */
export const providersAtom = atom<ProviderStatus[] | null>(null);

/** The harnesses under the roots of the settings; `null` until read. */
export const harnessesAtom = atom<Harness[] | null>(null);

/** The ids of the harnesses the person pinned, in their order. */
export const pinnedHarnessesAtom = atom(
	(get) => get(configAtom)?.pinnedHarnesses ?? [],
);

/** The harnesses in the order they are offered everywhere; `null` until read. */
export const orderedHarnessesAtom = atom((get) => {
	const harnesses = get(harnessesAtom);

	return (
		harnesses &&
		orderHarnesses(
			harnesses,
			get(pinnedHarnessesAtom),
			get(recentHarnessesAtom),
		)
	);
});

/** The shortcut being written: of which harness, and which one; a new one without it. */
export const shortcutDialogAtom = atom<{
	harnessId: string;
	index?: number;
} | null>(null);

/** Whether the catalogue is being read. */
export const catalogLoadingAtom = atom(false);

/** The tool agents start with, while it is installed. */
export const activeProviderAtom = atom((get) =>
	get(providersAtom)?.find(({ id, installed }) => installed && id === CLAUDE),
);

/** What each agent last said it is doing, by id. */
export const agentActivityAtom = atom<Record<string, AgentActivity>>({});

/** Since when each agent is doing what it does, in milliseconds, by id. */
export const agentSinceAtom = atom<Record<string, number>>({});

/** The tool each agent is using, when its provider says, by id. */
export const agentDetailAtom = atom<Record<string, string | undefined>>({});

/** The tool an agent asked the person for, by the id of the agent: allowed, it is at it. */
export const askedToolAtom = atom<Record<string, string | undefined>>({});

/** The subagents each agent has at work, by the id of the agent. */
export const agentWorkersAtom = atom<
	Readonly<Record<string, readonly AgentWorker[]>>
>({});

/** What each agent has, or had, in the background, by the id of the agent. */
export const agentJobsAtom = atom<
	Readonly<Record<string, readonly AgentJob[]>>
>({});

/** The agent whose jobs are being looked at; nothing for none. */
export const jobsOpenAtom = atom<string | null>(null);

/**
 * The agents that ended their turn and only wait for their subagents, by id: they take
 * what the person writes, and are still at work.
 */
export const restingAgentsAtom = atom<ReadonlySet<string>>(new Set<string>());

/**
 * The agents that wait for the person themselves, by id, and not one of their subagents:
 * what a subagent does meanwhile answers nothing.
 */
const ownWaitsAtom = atom<ReadonlySet<string>>(new Set<string>());

/** The tools an agent waits for its subagents in. */
const WORKER_TOOLS = new Set(['Agent', 'Task']);

/** The subagents that ended and were not told to the person yet. */
export const endedWorkersAtom = atom<readonly EndedWorker[]>([]);

/** What the session of each agent runs with, by the id of the agent. */
export const agentSessionsAtom = atom<Record<string, AgentSession>>({});

/** The mode each agent was asked to enter in, until its tool says which one it is in. */
const askedModesAtom = atom<Record<string, string>>({});

/** The mode an agent did not enter in, and the one it is in: told once. */
export const missedModeAtom = atom<{
	asked: string;
	id: string;
	mode: string;
} | null>(null);

const isSameMode = (one: string, other: string) =>
	one === other ||
	[one, other].every((mode) => mode === 'default' || mode === 'manual');

/**
 * How hard a session thinks now. What it says goes first. One that goes to another model
 * and says nothing more thinks as its settings say for that one, unless the person chose
 * it in that session: that goes along.
 */
const effortNow = (known: AgentSession | undefined, told: AgentSession) => {
	if (told.effort) return told.effort;

	const isAnother = Boolean(told.model) && told.model !== known?.model;

	return isAnother && !known?.isEffortPicked
		? told.savedEffort || known?.effort || ''
		: known?.effort || told.savedEffort || '';
};

/**
 * Keeps that a session was put in its fast mode, or out of it, from the app. Its tool says
 * nothing until its next turn, and what it says then is what counts.
 */
export const pickFastAtom = atom(
	null,
	(get, set, { id, fast }: { fast: boolean; id: string }) => {
		const known = get(agentSessionsAtom)[id];

		set(agentSessionsAtom, {
			...get(agentSessionsAtom),
			[id]: {
				...(known ?? { effort: '', id, mode: '', model: '' }),
				fast,
			},
		});
	},
);

/** Keeps what the session of an agent runs with, as its tool tells it. */
export const agentSessionAtom = atom(
	null,
	(get, set, session: AgentSession) => {
		const known = get(agentSessionsAtom)[session.id];
		const { [session.id]: asked, ...others } = get(askedModesAtom);

		// an account or a model may not have the mode that was asked for
		if (asked && session.mode) {
			set(askedModesAtom, others);
			if (!isSameMode(asked, session.mode))
				set(missedModeAtom, {
					id: session.id,
					asked,
					mode: session.mode,
				});
		}

		// a hook is not told all of it each time: what it leaves out is kept
		const now: AgentSession = {
			id: session.id,
			effort: effortNow(known, session),
			fast: session.fast ?? known?.fast,
			isEffortPicked: known?.isEffortPicked,
			mode: session.mode || known?.mode || '',
			model: session.model || known?.model || '',
			savedModel: session.savedModel || known?.savedModel,
		};

		if (
			known?.effort === now.effort &&
			known.fast === now.fast &&
			known.mode === now.mode &&
			known.model === now.model &&
			known.savedModel === now.savedModel
		)
			return;

		set(agentSessionsAtom, {
			...get(agentSessionsAtom),
			[session.id]: now,
		});
	},
);

/**
 * Keeps what is known of a session after the person changed it from the app: what
 * was changed, and what is not known any more until the tool tells it again.
 */
export const agentSessionChangedAtom = atom(
	null,
	(get, set, session: AgentSession) =>
		set(agentSessionsAtom, {
			...get(agentSessionsAtom),
			[session.id]: session,
		}),
);

/** The plain terminals where the person has Claude open, by the id of their pane. */
export const claudePanesAtom = atom<ReadonlySet<string>>(new Set<string>());

/** The terminals whose Claude tells what it does itself: it has the plugin of the app. */
export const tellingPanesAtom = atom<ReadonlySet<string>>(new Set<string>());

/** The terminals whose Claude was seen at work, by its screen or by what it tells. */
const workedPanesAtom = atom<ReadonlySet<string>>(new Set<string>());

/** How a Claude opened by hand is joined to the app. */
export type ClaudeJoin = 'joined' | 'new' | 'silent';

/**
 * How the Claude of each terminal is joined to the app, by the id of its pane: one that
 * worked and told nothing started without the plugin, and only starting it again gives
 * it to it. One that did not work yet is not known.
 */
export const claudeJoinsAtom = atom((get) => {
	const telling = get(tellingPanesAtom);
	const worked = get(workedPanesAtom);

	return new Map<string, ClaudeJoin>(
		[...get(claudePanesAtom)].map((id) => {
			if (telling.has(id)) return [id, 'joined'];

			return [id, worked.has(id) ? 'silent' : 'new'];
		}),
	);
});

/** The terminals where what Claude asks for, by its screen, is a permission. */
export const leavePanesAtom = atom<ReadonlySet<string>>(new Set<string>());

/** Tells whether a terminal runs Claude; what was known of its session goes with it. */
export const claudePaneAtom = atom(
	null,
	(get, set, { paneId, isOn }: { paneId: string; isOn: boolean }) => {
		const panes = get(claudePanesAtom);

		if (panes.has(paneId) === isOn) return;

		const others = [...panes].filter((other) => other !== paneId);

		set(claudePanesAtom, new Set(isOn ? [...others, paneId] : others));
		set(agentSessionsAtom, ({ [paneId]: _gone, ...rest }) => rest);
		set(agentActivityAtom, ({ [paneId]: _gone, ...rest }) => rest);
		set(
			tellingPanesAtom,
			new Set([...get(tellingPanesAtom)].filter((one) => one !== paneId)),
		);
		set(
			workedPanesAtom,
			new Set([...get(workedPanesAtom)].filter((one) => one !== paneId)),
		);
	},
);

/** What an agent shows beside its terminal. */
export interface ShownPanel {
	/** Goes up each time the page was written: it is loaded again. */
	version: number;
	/** Why what was asked cannot be shown. */
	error?: string;
	/** The person closed it: it is there to be shown again. */
	isClosed?: boolean;
	panel?: Panel;
}

/** The panel of each agent that has one, by id. */
export const agentPanelsAtom = atom<Record<string, ShownPanel>>({});

/** Keeps the panel an agent asked to show, or why it cannot be shown. */
export const agentPanelAtom = atom(
	null,
	(get, set, { id, error, panel }: AgentPanel) => {
		const panels = get(agentPanelsAtom);

		set(agentPanelsAtom, {
			...panels,
			[id]: {
				error: error ?? undefined,
				panel: panel ?? undefined,
				version: (panels[id]?.version ?? 0) + 1,
			},
		});
	},
);

/** Closes the panel of an agent, or shows it again. */
export const closePanelAtom = atom(
	null,
	(get, set, id: string, isClosed: boolean) => {
		const panels = get(agentPanelsAtom);
		const shown = panels[id];

		if (shown)
			set(agentPanelsAtom, { ...panels, [id]: { ...shown, isClosed } });
	},
);

/** Loads the panel of an agent again: its page was written. */
export const agentPanelChangedAtom = atom(null, (get, set, id: string) => {
	const panels = get(agentPanelsAtom);
	const shown = panels[id];

	if (shown)
		set(agentPanelsAtom, {
			...panels,
			[id]: { ...shown, version: shown.version + 1 },
		});
});

/** The panes that run an agent, in the order of their tabs. */
export const agentPanesAtom = atom((get) =>
	get(workspaceAtom)
		.tabs.flatMap(({ panes }) => panes)
		.filter((pane) => pane.agent),
);

/** The panes something can be told in: agents, and terminals with Claude open. */
export const toldPanesAtom = atom((get) => {
	const claude = get(claudePanesAtom);

	return get(workspaceAtom)
		.tabs.flatMap(({ panes }) => panes)
		.filter(
			(pane) =>
				pane.exitCode === undefined &&
				(pane.agent !== undefined || claude.has(pane.id)),
		);
});

/** Reads the harnesses and asks which tools are installed. */
export const loadCatalogAtom = atom(null, async (_get, set) => {
	set(catalogLoadingAtom, true);

	try {
		const [providers, harnesses] = await Promise.all([
			ipc().providersStatus(),
			ipc().harnessList(),
		]);

		set(providersAtom, providers);
		set(harnessesAtom, harnesses);
	} catch (error) {
		toast(errorWords(error), { tone: 'danger' });
	} finally {
		set(catalogLoadingAtom, false);
	}
});

/** Reads the harnesses again, and nothing else: the settings changed what they are. */
export const loadHarnessesAtom = atom(null, async (_get, set) => {
	set(catalogLoadingAtom, true);

	try {
		set(harnessesAtom, await ipc().harnessList());
	} catch (error) {
		toast(errorWords(error), { tone: 'danger' });
	} finally {
		set(catalogLoadingAtom, false);
	}
});

/** Changes the folders harnesses are looked for in, and looks in them. */
export const setHarnessRootsAtom = atom(
	null,
	async (_get, set, harnessRoots: HarnessRoot[]) => {
		// what was found until now is not of these folders
		set(catalogLoadingAtom, true);
		await set(updateConfigAtom, (config) => ({ ...config, harnessRoots }));
		await set(loadHarnessesAtom);
	},
);

/** Changes how a harness is shown to this person; an empty value takes it back. */
export const styleHarnessAtom = atom(
	null,
	async (
		_get,
		set,
		{ id, look }: { id: string; look: Partial<HarnessLook> },
	) => {
		await set(updateConfigAtom, (config) => ({
			...config,
			harnessOverrides: withHarnessLook(
				config.harnessOverrides,
				id,
				look,
			),
		}));
		await set(loadHarnessesAtom);
	},
);

/**
 * The settings with a harness pinned after the ones that are, or with its pin out.
 *
 * @param id - the harness
 *
 * @returns what changes the settings
 */
export const withPin = (id: string) => (config: Config) => ({
	...config,
	pinnedHarnesses: config.pinnedHarnesses.includes(id)
		? config.pinnedHarnesses.filter((other) => other !== id)
		: [...config.pinnedHarnesses, id],
});

/**
 * The settings with the pinned harnesses in an order. One that is pinned and was not
 * found now keeps its pin, after them.
 *
 * @param ids - the ones that were found, in their order
 *
 * @returns what changes the settings
 */
export const withPinsInOrder = (ids: readonly string[]) => (config: Config) => ({
	...config,
	pinnedHarnesses: [
		...ids,
		...config.pinnedHarnesses.filter((id) => !ids.includes(id)),
	],
});

/** Pins a harness, or takes its pin out. */
export const togglePinAtom = atom(null, (_get, set, id: string) =>
	set(updateConfigAtom, withPin(id)),
);

/** Puts the pinned harnesses in an order. */
export const orderPinsAtom = atom(null, (_get, set, ids: readonly string[]) =>
	set(updateConfigAtom, withPinsInOrder(ids)),
);

/** The pinned harnesses that were found, by id, in order. */
export const shownPinsAtom = atom((get) => {
	const found = get(harnessesAtom) ?? [];

	return get(pinnedHarnessesAtom).filter((id) =>
		found.some((harness) => harness.id === id),
	);
});

/** Moves a pinned harness some places on, or back. */
export const shiftPinAtom = atom(
	null,
	(get, set, { id, step }: { id: string; step: number }) =>
		set(orderPinsAtom, shift(get(shownPinsAtom), id, step)),
);

/** How long an agent is given to go on after its last subagent, in milliseconds. */
const WAKING = 4000;

// an atom that writes itself only changes its value: what goes on from here is called
const tellState = (
	get: Getter,
	set: Setter,
	{ id, detail, state, workers: news }: AgentState,
) => {
	const rests = get(restingAgentsAtom).has(id);
	const setRests = (isOn: boolean) => {
		if (get(restingAgentsAtom).has(id) === isOn) return;

		const others = [...get(restingAgentsAtom)].filter((one) => one !== id);

		set(restingAgentsAtom, new Set(isOn ? [...others, id] : others));
	};

	if (news) {
		const before = get(agentWorkersAtom)[id] ?? [];
		const after = workersAfter(before, news);

		if (after !== before)
			set(agentWorkersAtom, {
				...get(agentWorkersAtom),
				[id]: after,
			});
		if (news.event === 'ended')
			set(endedWorkersAtom, [
				...get(endedWorkersAtom),
				endedWorker(id, before, after, news.worker),
			]);
		// what it asked the person for was answered: it goes on
		if (
			news.event === 'busy' &&
			get(agentActivityAtom)[id] === 'waiting' &&
			!get(ownWaitsAtom).has(id)
		)
			tellState(get, set, { id, state: 'working' });
		if (rests && after.length === 0)
			// Claude is woken up by the last one that ends. When it is not, nobody
			// is at work any more
			setTimeout(() => {
				if (
					get(restingAgentsAtom).has(id) &&
					!get(agentWorkersAtom)[id]?.length
				)
					tellState(get, set, { id, state: 'idle' });
			}, WAKING);
	}

	if (!state) return;
	// its screen, or its notices, say that it takes a prompt: with subagents at
	// work it is not done
	if (state === 'idle' && rests && get(agentWorkersAtom)[id]?.length) return;

	setRests(news?.event === 'left' && news.workers.length > 0);

	// what is asked while the agent is in a tool of its own is of that tool
	if (state !== 'waiting' || get(agentActivityAtom)[id] !== 'waiting') {
		const tool = get(agentDetailAtom)[id];
		const isOwn =
			state === 'waiting' &&
			get(agentActivityAtom)[id] === 'working' &&
			!!tool &&
			!WORKER_TOOLS.has(tool);

		if (get(askedToolAtom)[id] !== (isOwn ? tool : undefined))
			set(askedToolAtom, {
				...get(askedToolAtom),
				[id]: isOwn ? tool : undefined,
			});
		if (get(ownWaitsAtom).has(id) !== isOwn)
			set(
				ownWaitsAtom,
				new Set([
					...[...get(ownWaitsAtom)].filter((one) => one !== id),
					...(isOwn ? [id] : []),
				]),
			);
	}

	// told at every event of the agent, mostly what it already said: only what
	// changes is written, and who follows the agents is not drawn again for nothing
	if (get(agentActivityAtom)[id] !== state) {
		set(agentSinceAtom, { ...get(agentSinceAtom), [id]: Date.now() });
		set(agentActivityAtom, { ...get(agentActivityAtom), [id]: state });
	}

	if (get(agentDetailAtom)[id] !== detail)
		set(agentDetailAtom, { ...get(agentDetailAtom), [id]: detail });
};

/** What the screen of a Claude says. */
export interface ScreenTold {
	/** Whether it asks for leave to do something. */
	isLeave?: boolean;
	paneId: string;
	state: AgentActivity;
}

/**
 * What the screen of a Claude opened by hand says it is at. One that tells it itself is
 * believed before its screen, save that it rests: interrupted, it does not say so.
 */
export const claudeScreenAtom = atom(
	null,
	(get, set, { isLeave = false, paneId, state }: ScreenTold) => {
		if (!get(claudePanesAtom).has(paneId)) return;
		if (get(leavePanesAtom).has(paneId) !== isLeave) {
			const others = [...get(leavePanesAtom)].filter(
				(one) => one !== paneId,
			);

			set(
				leavePanesAtom,
				new Set(isLeave ? [...others, paneId] : others),
			);
		}
		if (state === 'working' && !get(workedPanesAtom).has(paneId))
			set(workedPanesAtom, new Set([...get(workedPanesAtom), paneId]));
		if (get(tellingPanesAtom).has(paneId) && state !== 'idle') return;

		tellState(get, set, { id: paneId, state });
	},
);

/** Keeps what an agent says it is doing. */
export const agentStateAtom = atom(null, (get, set, told: AgentState) => {
	if (told.jobs) {
		const before = get(agentJobsAtom)[told.id] ?? [];
		const after = jobsAfter(before, told.jobs, Date.now());

		if (after !== before)
			set(agentJobsAtom, { ...get(agentJobsAtom), [told.id]: after });
	}

	if (
		get(claudePanesAtom).has(told.id) &&
		!get(tellingPanesAtom).has(told.id)
	)
		set(tellingPanesAtom, new Set([...get(tellingPanesAtom), told.id]));

	tellState(get, set, told);
});

/** Lets go of what was known of an agent that was closed. */
export const forgetAgentAtom = atom(null, (get, set, id: string) => {
	const without = <Value>(all: Readonly<Record<string, Value>>) => {
		if (!(id in all)) return all;

		const { [id]: _gone, ...rest } = all;

		return rest;
	};

	set(agentActivityAtom, without);
	set(agentSinceAtom, without);
	set(agentDetailAtom, without);
	set(askedToolAtom, without);
	set(agentWorkersAtom, without);
	set(agentJobsAtom, without);
	set(agentSessionsAtom, without);
	set(agentPanelsAtom, without);
	if (get(ownWaitsAtom).has(id))
		set(
			ownWaitsAtom,
			new Set([...get(ownWaitsAtom)].filter((one) => one !== id)),
		);
	if (get(restingAgentsAtom).has(id))
		set(
			restingAgentsAtom,
			new Set([...get(restingAgentsAtom)].filter((one) => one !== id)),
		);
});

/**
 * Creates an agent the way a strategy says, and opens the session that writes it in a
 * tab of its own. What goes wrong is thrown: the form that asked shows it.
 */
export const createAgentAtom = atom(
	null,
	async (get, set, request: CreationRequest, accountId?: string) => {
		const provider = get(activeProviderAtom);

		if (!provider) throw new Error('Claude Code is not installed');

		const launch = await ipc().agentCreate(request, provider.id, accountId);

		set(openPaneAtom, {
			id: crypto.randomUUID(),
			cwd: launch.cwd,
			kind: 'agent',
			title: launch.title,
			agent: {
				harnessId: launch.cwd,
				id: launch.id,
				providerId: provider.id,
				reportsState: launch.reportsState,
			},
			launch: {
				...(accountId && { accountId }),
				args: launch.args,
				command: launch.command,
				cwd: launch.cwd,
				env: launch.env,
			},
		});
		// the new harness is in its folder already: the catalogue shows it
		await set(loadCatalogAtom);
	},
);

/**
 * Has the core make an agent ready to run, and gives the pane it runs in. It says so
 * when it cannot be.
 */
export const agentPaneAtom = atom(
	null,
	async (
		get,
		set,
		{
			accountId: account,
			harnessId,
			providerId,
			mode,
			prompt,
			resume,
		}: {
			/**
			 * The account of Claude it runs with: the main one when it is empty, and the
			 * one its folder starts with when none is named.
			 */
			accountId?: string;
			harnessId: string;
			providerId: string;
			/** The mode it enters in this once. */
			mode?: string;
			prompt?: string;
			resume?: boolean;
		},
	): Promise<NewPane | undefined> => {
		try {
			// it is made ready by what the settings say: a rule just added is among them
			await configSaved();

			const folder =
				get(harnessesAtom)?.find(({ id }) => id === harnessId)?.path ??
				harnessId;
			const accountId =
				(account ?? get(folderStartAtom)(folder).account) || undefined;
			const launch = await ipc().agentPrepare({
				accountId,
				harnessId,
				providerId,
				mode,
				prompt,
				resume,
			});

			if (launch.mode) {
				// its tool says nothing of it until it is asked something: until then
				// the one it was asked to enter in is shown
				set(agentSessionAtom, {
					id: launch.id,
					effort: '',
					mode: launch.mode,
					model: '',
				});
				set(askedModesAtom, (asked) => ({
					...asked,
					[launch.id]: launch.mode,
				}));
			}

			if (launch.panel || launch.panelError)
				set(agentPanelAtom, {
					id: launch.id,
					error: launch.panelError || null,
					panel: launch.panel,
				});

			// a folder with Claude open in it is not one of the harnesses
			if (get(harnessesAtom)?.some(({ id }) => id === harnessId))
				set(rememberHarnessAtom, harnessId);
			void set(notePlaceAtom, { kind: 'agent', path: harnessId });

			return {
				id: crypto.randomUUID(),
				cwd: launch.cwd,
				kind: 'agent',
				title: launch.title,
				agent: {
					harnessId,
					id: launch.id,
					providerId,
					reportsState: launch.reportsState,
				},
				launch: {
					...(accountId && { accountId }),
					args: launch.args,
					command: launch.command,
					cwd: launch.cwd,
					env: launch.env,
				},
			};
		} catch (error) {
			toast(errorWords(error), { tone: 'danger' });

			return undefined;
		}
	},
);

/** What opening an agent does when nothing else is said. */
export const agentOpeningAtom = atom<AgentOpening>(
	(get) => get(configAtom)?.agents.openWith ?? 'claude',
);

/** Whether an agent can be opened: a terminal always, Claude once it is installed. */
export const canOpenAgentAtom = atom(
	(get) =>
		get(agentOpeningAtom) === 'terminal' ||
		get(activeProviderAtom) !== undefined,
);

/**
 * Opens an agent in a tab of its own, from the folder of its harness: with Claude at
 * work in it, or with only a terminal, as the settings say unless it is told here. A
 * prompt is for Claude.
 */
export const startAgentAtom = atom(
	null,
	async (
		get,
		set,
		{
			accountId,
			harness,
			mode,
			opening = get(agentOpeningAtom),
			prompt,
		}: {
			accountId?: string;
			harness: Harness;
			/** The mode it enters in this once, whatever its harness is set to. */
			mode?: string;
			opening?: AgentOpening;
			prompt?: string;
		},
	) => {
		const look = isTabColor(harness.color)
			? { color: harness.color }
			: undefined;

		if (opening === 'terminal' && prompt === undefined) {
			set(
				openTerminalAtom,
				undefined,
				harness.path,
				{
					...look,
					name: harness.name,
					...get(folderLookAtom)(harness.path),
				},
				accountId,
			);

			return true;
		}

		const provider = get(activeProviderAtom);

		if (!provider) return false;

		const pane = await set(agentPaneAtom, {
			accountId,
			harnessId: harness.id,
			providerId: provider.id,
			mode,
			prompt,
		});

		if (pane) set(openPaneAtom, pane, look);

		// who asked keeps what was written for it when it did not open
		return pane !== undefined;
	},
);

/**
 * Opens Claude in a folder, in a tab of its own or in the place of a pane: on a new
 * conversation, or on the last one that was had there.
 */
export const openClaudeAtom = atom(
	null,
	async (
		get,
		set,
		{
			accountId,
			folder,
			inPlaceOf,
			look,
			resume = false,
		}: {
			accountId?: string;
			folder: string;
			/** The pane it takes the place of; it opens in a tab of its own otherwise. */
			inPlaceOf?: string;
			look?: { color: TabColor };
			resume?: boolean;
		},
	) => {
		const provider = get(activeProviderAtom);

		if (!provider) return;

		const pane = await set(agentPaneAtom, {
			accountId,
			harnessId: folder,
			providerId: provider.id,
			resume,
		});

		if (!pane) return;

		const isPlaced =
			inPlaceOf !== undefined &&
			set(agentInPlaceAtom, {
				agent: pane,
				isEnded: get(claudePanesAtom).has(inPlaceOf),
				paneId: inPlaceOf,
			});

		if (!isPlaced) set(openPaneAtom, pane, look);
	},
);

/**
 * Asks the person for a folder, with the dialog of the system, and has harnesses
 * looked for in it. It gives the folder; nothing when the person left the dialog.
 */
export const addHarnessFolderAtom = atom(null, async (get, set) => {
	const path = await ipc().folderPick();

	if (!path) return null;

	const roots = get(configAtom)?.harnessRoots ?? [];

	if (!roots.some((root) => root.path === path)) {
		await set(setHarnessRootsAtom, [...roots, { path, pattern: '' }]);
	}

	return path;
});
