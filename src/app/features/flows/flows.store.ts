import { errorWords } from '../../ipc/error-words.ts';
import { appTexts } from '../../i18n/texts.hook.ts';
import { toast } from '#libs/ui-core';
import { atom, type Getter, type Setter } from 'jotai';
import { type Flow } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import {
	configAtom,
	configSaved,
	updateConfigAtom,
} from '../../store/config.store.ts';
import { CLAUDE } from '../agents/agents.model.ts';
import { shownTabsAtom } from '../../layout/layout.store.ts';
import { pushNoticeAtom } from '../notifications/notifications.store.ts';
import { quietAtom } from '../notifications/quiet.store.ts';
import { type TabColor } from '../workspace/tabs.model.ts';
import {
	closePaneAtom,
	focusTabAtom,
	openPaneAtom,
	openPaneBehindAtom,
	workspaceAtom,
} from '../workspace/workspace.store.ts';
import {
	advance,
	type FlowAction,
	type FlowEvent,
	type FlowRun,
	newRun,
	type StepRun,
	stepRun,
} from './flow-run.model.ts';
import { findStep, stepLaunch, tidy } from './flow.model.ts';

/** The flows of the settings. */
export const flowsAtom = atom((get) => get(configAtom)?.flows ?? []);

/** The run of each flow that was started in this window, by the id of its flow. */
export const flowRunsAtom = atom<Record<string, FlowRun>>({});

/** The step each view of a flow shows the terminal of, by the id of its flow. */
export const flowSelectionAtom = atom<Record<string, string | undefined>>({});

/** The panes of agents a view of a flow is showing now: nobody else mounts them. */
export const flowShownPanesAtom = atom<string[]>([]);

/** The words the notices of a flow are written with. */
export interface FlowNoticeTexts {
	asking: (flow: string, step: string) => string;
	askingFlow: (flow: string) => string;
	done: (flow: string) => string;
	paused: (flow: string) => string;
}

/** Set by the interface, in its language: the store has no words of its own. */
export const flowNoticeTextsAtom = atom<FlowNoticeTexts | null>(null);

/**
 * The pane a flow is shown in.
 *
 * @param flowId - the flow
 *
 * @returns the id of its pane, and of its tab
 */
export const flowPaneId = (flowId: string) => `flow:${flowId}`;

/** Keeps a flow in the settings: a new one, or one that changed. */
export const saveFlowAtom = atom(null, async (_get, set, flow: Flow) => {
	const tidied = tidy(flow);

	await set(updateConfigAtom, (config) => ({
		...config,
		flows: config.flows.some(({ id }) => id === tidied.id)
			? config.flows.map((other) =>
					other.id === tidied.id ? tidied : other,
				)
			: [...config.flows, tidied],
	}));
});

/** Opens the view of a flow, or goes to it when it is open. */
export const openFlowAtom = atom(null, (get, set, flow: Flow) => {
	const id = flowPaneId(flow.id);

	if (get(workspaceAtom).tabs.some((tab) => tab.id === id)) {
		set(focusTabAtom, id);

		return;
	}

	set(
		openPaneAtom,
		{
			flowId: flow.id,
			id,
			kind: 'flow',
			launch: { args: [], command: '', cwd: '', env: {} },
			title: flow.name,
		},
		{ icon: 'workflow' },
	);
});

/** Writes down something about the agent of a step, once it started. */
const patchStep = (
	get: Getter,
	set: Setter,
	flowId: string,
	stepId: string,
	change: Partial<StepRun>,
) => {
	const run = get(flowRunsAtom)[flowId];

	// only a step that is still the one that was started
	if (run && stepRun(run, stepId).status === 'running')
		set(flowRunsAtom, {
			...get(flowRunsAtom),
			[flowId]: {
				...run,
				steps: {
					...run.steps,
					[stepId]: { ...stepRun(run, stepId), ...change },
				},
			},
		});
};

/** Ends the agent of a step: its tab, or its run with no terminal. */
const halt = (
	set: Setter,
	step: Pick<StepRun, 'agentId' | 'paneId' | 'runId'>,
) => {
	if (step.paneId) set(closePaneAtom, step.paneId, true);
	if (step.runId) {
		void ipc()
			.schedule.stop(step.runId)
			.catch(() => undefined);
		if (step.agentId)
			void ipc()
				.agentEnd(step.agentId)
				.catch(() => undefined);
	}
};

/** Starts the agent of a step, in a tab behind the current one or with no terminal. */
const launch = async (
	get: Getter,
	set: Setter,
	flow: Flow,
	run: FlowRun,
	action: Extract<FlowAction, { type: 'launch' }>,
	tell: (event: FlowEvent) => Promise<void>,
) => {
	const step = findStep(flow, action.stepId);

	if (!step) return;

	const provider = get(configAtom)?.providers.find(({ id }) => id === CLAUDE);
	const request = {
		harnessId: step.harness,
		providerId: CLAUDE,
		...stepLaunch(
			flow,
			step,
			{
				delivery: action.delivery,
				folder: flow.folder,
				goal: run.goal,
				reason: action.reason,
				round: run.rounds + 1,
			},
			provider,
		),
	};

	// preparing it takes a moment, and the flow may be stopped meanwhile: what was
	// prepared for a step that does not run any more is ended, not left with no owner
	const isWanted = () =>
		get(flowRunsAtom)[flow.id]?.steps[step.id]?.status === 'running';

	try {
		await configSaved();

		if (step.runIn === 'headless') {
			const started = await ipc().flowStepHeadless({
				...request,
				timeoutMinutes: step.timeoutMinutes,
			});

			if (!isWanted()) return halt(set, started);

			patchStep(get, set, flow.id, step.id, {
				...started,
				startedAt: Date.now(),
			});

			return;
		}

		const started = await ipc().agentPrepare(request);

		if (!isWanted()) {
			void ipc()
				.agentEnd(started.id)
				.catch(() => undefined);

			return;
		}

		const paneId = crypto.randomUUID();

		set(
			openPaneBehindAtom,
			{
				id: paneId,
				cwd: started.cwd,
				kind: 'agent',
				title: started.title,
				agent: {
					harnessId: step.harness,
					id: started.id,
					providerId: CLAUDE,
					reportsState: started.reportsState,
				},
				launch: {
					args: started.args,
					command: started.command,
					cwd: started.cwd,
					env: started.env,
				},
			},
			{
				id: `flow-group:${flow.id}`,
				color: 'purple' satisfies TabColor,
				name: flow.name,
			},
		);
		patchStep(get, set, flow.id, step.id, {
			agentId: started.id,
			paneId,
			startedAt: Date.now(),
		});
		// the terminal of what just started is the one worth looking at
		set(flowSelectionAtom, {
			...get(flowSelectionAtom),
			[flow.id]: step.id,
		});
	} catch (error) {
		await tell({
			stepId: step.id,
			text: errorWords(error),
			type: 'broken',
		});
	}
};

/** Tells the person of something a flow wants them for, or that it ended. */
const notify = (
	get: Getter,
	set: Setter,
	flow: Flow,
	action: Extract<FlowAction, { type: 'notify' }>,
) => {
	const texts = get(flowNoticeTextsAtom);

	if (!texts) return;

	const step = action.stepId ? findStep(flow, action.stepId) : undefined;
	const title =
		action.kind === 'done'
			? texts.done(flow.name)
			: action.kind === 'paused'
				? texts.paused(flow.name)
				: step
					? texts.asking(flow.name, step.name)
					: texts.askingFlow(flow.name);
	const tabId = flowPaneId(flow.id);
	// what the person is looking at needs no telling
	const isSeen = get(shownTabsAtom).includes(tabId) && document.hasFocus();

	if (isSeen) return;

	set(pushNoticeAtom, {
		tabId,
		title,
		tone: action.kind === 'done' ? 'success' : 'warning',
	});

	// listed all the same; the system says nothing while the person asked for quiet
	if (get(quietAtom)) return;

	void ipc()
		.agentAlert({
			body: '',
			paneId: tabId,
			title,
			urgent: action.kind !== 'done',
		})
		.catch(() => undefined);
};

interface FlowDispatch {
	flowId: string;
	event: FlowEvent;
	/** What the person asks for, when the flow starts. */
	goal?: string;
}

/**
 * Tells a flow that something happened, and does what follows from it: starts
 * agents, runs checks, ends what is no longer wanted, tells the person. A plain
 * function, as what follows tells the flow again: an atom that sets itself keeps
 * the value instead of running.
 *
 * @param get - reads the stores
 * @param set - writes them
 * @param dispatch - the flow, and what happened
 */
const dispatchFlow = async (
	get: Getter,
	set: Setter,
	{ flowId, event, goal = '' }: FlowDispatch,
): Promise<void> => {
	const flow = get(flowsAtom).find(({ id }) => id === flowId);
	const before =
		event.type === 'start'
			? flow && newRun(flow, goal)
			: get(flowRunsAtom)[flowId];

	if (!flow || !before) return;

	const { actions, run } = advance(flow, before, event);

	if (run === before && actions.length === 0) return;

	set(flowRunsAtom, { ...get(flowRunsAtom), [flowId]: run });

	const check = async (command: string, minutes: number) => {
		try {
			return await ipc().flowCheck(
				flow.folder,
				command,
				Math.max(1, minutes) * 60,
			);
		} catch (error) {
			return { ok: false, output: String(error) };
		}
	};

	await Promise.all(
		actions.map(async (action) => {
			const step =
				'stepId' in action && action.stepId
					? findStep(flow, action.stepId)
					: undefined;

			switch (action.type) {
				case 'halt':
					// what it was before this event: a step sent back has
					// already forgotten its agent
					halt(set, stepRun(before, action.stepId));
					break;
				case 'launch':
					// the tab of the attempt before is of no use any more
					halt(set, stepRun(before, action.stepId));
					await launch(get, set, flow, run, action, (event) =>
						dispatchFlow(get, set, { flowId, event }),
					);
					break;
				case 'check':
					if (step)
						await dispatchFlow(get, set, {
							flowId,
							event: {
								...(await check(
									step.check,
									step.timeoutMinutes,
								)),
								stepId: step.id,
								type: 'checked',
							},
						});
					break;
				case 'finishCheck':
					await dispatchFlow(get, set, {
						flowId,
						event: {
							...(await check(flow.finishCommand, 10)),
							type: 'finishChecked',
						},
					});
					break;
				case 'notify':
					notify(get, set, flow, action);
					break;
			}
		}),
	);
};

/** Tells a flow that something happened: see `dispatchFlow`. */
export const dispatchFlowAtom = atom(null, (get, set, dispatch: FlowDispatch) =>
	dispatchFlow(get, set, dispatch),
);

/** Starts a flow toward a goal; one that runs already is left as it is. */
export const startFlowAtom = atom(
	null,
	async (get, set, { flow, goal }: { flow: Flow; goal: string }) => {
		const running = get(flowRunsAtom)[flow.id];

		if (running?.status === 'running' || running?.status === 'paused') {
			toast(appTexts().flows.alreadyRuns(flow.name), { tone: 'warning' });

			return;
		}

		// what the run before left open is closed: its agents are of no use now
		for (const step of Object.values(running?.steps ?? {}))
			if (step.paneId) set(closePaneAtom, step.paneId, true);

		await set(dispatchFlowAtom, {
			flowId: flow.id,
			event: { type: 'start' },
			goal,
		});
	},
);

/** Forgets a flow; its view closes. A flow that runs is stopped first. */
export const removeFlowAtom = atom(null, async (get, set, flowId: string) => {
	await set(dispatchFlowAtom, { flowId, event: { type: 'stop' } });
	set(closePaneAtom, flowPaneId(flowId), true);
	set(flowRunsAtom, ({ [flowId]: _gone, ...kept }) => kept);
	await set(updateConfigAtom, (config) => ({
		...config,
		flows: config.flows.filter(({ id }) => id !== flowId),
	}));
});
