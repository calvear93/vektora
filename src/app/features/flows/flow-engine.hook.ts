import { useAtomValue, useSetAtom, useStore } from 'jotai';
import { useEffect } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ipc } from '../../ipc/ipc.ts';
import { agentActivityAtom } from '../agents/agents.store.ts';
import { workspaceAtom } from '../workspace/workspace.store.ts';
import { type FlowRun, interrupted, isLive } from './flow-run.model.ts';
import { stepsOf } from './flow.model.ts';
import {
	dispatchFlowAtom,
	flowNoticeTextsAtom,
	flowRunsAtom,
	flowsAtom,
} from './flows.store.ts';

/** How long a verdict is waited for after its agent went quiet, in milliseconds. */
const VERDICT_GRACE = 2500;

/** How often the time of each step is looked at, in milliseconds. */
const TIMEOUT_TICK = 15_000;

/** Where the runs of this window are kept between two runs of the app. */
const runsKey = () => `vektora.flow-runs.${ipc().window.label}`;

const readRuns = (): Record<string, FlowRun> => {
	try {
		const kept: unknown = JSON.parse(
			localStorage.getItem(runsKey()) ?? '{}',
		);

		return kept && typeof kept === 'object'
			? Object.fromEntries(
					Object.entries(kept as Record<string, FlowRun>)
						.filter(
							([, run]) => run && typeof run.steps === 'object',
						)
						.map(([id, run]) => [id, interrupted(run)]),
				)
			: {};
	} catch {
		return {};
	}
};

/**
 * Runs the flows of this window: hears what their agents say and do, and tells each
 * flow. Mounted once, by the layout of the app.
 *
 * - a verdict is the word of an agent on its step;
 * - an agent that goes quiet, or whose terminal is gone, with no verdict has the
 *   step ask the person;
 * - a run with no terminal that ends tells how it went;
 * - a step that takes longer than it may is ended.
 */
export const useFlowEngine = () => {
	const store = useStore();
	const texts = useAppTexts().flows.notices;
	const setTexts = useSetAtom(flowNoticeTextsAtom);
	const setRuns = useSetAtom(flowRunsAtom);
	const dispatch = useSetAtom(dispatchFlowAtom);
	const runs = useAtomValue(flowRunsAtom);
	const activity = useAtomValue(agentActivityAtom);
	const { tabs } = useAtomValue(workspaceAtom);

	useEffect(() => setTexts(texts), [setTexts, texts]);

	// what was kept of the runs of this window: what ran then does not any more
	useEffect(() => {
		setRuns(readRuns());
	}, [setRuns]);

	useEffect(() => {
		try {
			localStorage.setItem(runsKey(), JSON.stringify(runs));
		} catch {
			// no room to keep them: they are still shown while the app is open
		}
	}, [runs]);

	useEffect(() => {
		/** The step an agent runs, among the runs that go on. */
		const stepOf = (agentId: string) => {
			for (const [flowId, run] of Object.entries(store.get(flowRunsAtom)))
				for (const [stepId, step] of Object.entries(run.steps))
					if (step.agentId === agentId && isLive(run))
						return { flowId, stepId };

			return undefined;
		};
		const verdicts = ipc().onAgentVerdict(({ id, ok, text }) => {
			const found = stepOf(id);

			if (!found) return;

			const step =
				store.get(flowRunsAtom)[found.flowId]?.steps[found.stepId];

			void dispatch({
				flowId: found.flowId,
				event: { stepId: found.stepId, ok, text, type: 'verdict' },
			});
			// an agent with no terminal has said its last word: nobody closes a tab
			// that would tell the core to stop following it
			if (step?.runId && !step.paneId)
				void ipc()
					.agentEnd(id)
					.catch(() => undefined);
		});
		// a run with no terminal that ended and gave no verdict: it failed, or it
		// said nothing
		const ended = async () => {
			const known = await ipc()
				.schedule.runs()
				.catch(() => []);

			for (const [flowId, run] of Object.entries(store.get(flowRunsAtom)))
				for (const [stepId, step] of Object.entries(run.steps)) {
					const headless = known.find(({ id }) => id === step.runId);

					if (
						!isLive(run) ||
						step.status !== 'running' ||
						!headless?.endedAt
					)
						continue;

					// its run is over: the core has nothing more to follow of it
					if (step.agentId)
						void ipc()
							.agentEnd(step.agentId)
							.catch(() => undefined);

					setTimeout(() => {
						const now =
							store.get(flowRunsAtom)[flowId]?.steps[stepId];

						// the same run, still with no verdict: the step may have been
						// started again since, and that one is not over
						if (
							now?.status === 'running' &&
							now.runId === headless.id
						)
							void dispatch({
								flowId,
								event:
									headless.status === 'ok'
										? { stepId, type: 'ended' }
										: {
												stepId,
												ok: false,
												type: 'verdict',
												text:
													headless.summary ||
													headless.status,
											},
							});
					}, VERDICT_GRACE);
				}
		};
		const schedule = ipc().schedule.onChanged(() => void ended());
		const clock = setInterval(() => {
			const flows = store.get(flowsAtom);

			for (const [flowId, run] of Object.entries(
				store.get(flowRunsAtom),
			)) {
				const flow = flows.find(({ id }) => id === flowId);

				if (!flow || !isLive(run)) continue;

				for (const step of stepsOf(flow)) {
					const { startedAt, status } = run.steps[step.id] ?? {};

					if (
						status === 'running' &&
						startedAt &&
						step.timeoutMinutes > 0 &&
						Date.now() - startedAt > step.timeoutMinutes * 60_000
					)
						void dispatch({
							flowId,
							event: { stepId: step.id, type: 'timeout' },
						});
				}
			}
		}, TIMEOUT_TICK);

		return () => {
			clearInterval(clock);
			for (const stop of [verdicts, schedule])
				void (async () => (await stop)())();
		};
	}, [dispatch, store]);

	// an agent that ended its turn, or whose terminal is gone, with no verdict: after
	// a moment (its verdict may be on its way), its step asks the person
	useEffect(() => {
		const open = new Map(
			tabs.flatMap(({ panes }) => panes).map((pane) => [pane.id, pane]),
		);
		const quiet = Object.entries(runs).flatMap(([flowId, run]) =>
			isLive(run)
				? Object.entries(run.steps)
						.filter(([, step]) => {
							if (step.status !== 'running' || !step.paneId)
								return false;

							const pane = open.get(step.paneId);

							return (
								!pane ||
								pane.exitCode !== undefined ||
								(step.agentId !== undefined &&
									activity[step.agentId] === 'idle')
							);
						})
						.map(([stepId, step]) => ({
							agentId: step.agentId,
							flowId,
							stepId,
						}))
				: [],
		);

		if (quiet.length === 0) return;

		const timer = setTimeout(() => {
			for (const { agentId, flowId, stepId } of quiet) {
				const now = store.get(flowRunsAtom)[flowId]?.steps[stepId];

				// the same agent, still at the same point
				if (now?.status === 'running' && now.agentId === agentId)
					void dispatch({
						flowId,
						event: { stepId, type: 'ended' },
					});
			}
		}, VERDICT_GRACE);

		return () => clearTimeout(timer);
	}, [activity, dispatch, runs, store, tabs]);
};
