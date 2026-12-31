import { type Flow, type FlowStep } from '../../ipc/ipc.model.ts';
import { findStep, stageOf } from './flow.model.ts';

/** How a step of a run is. */
export type StepStatus =
	/** It needs the person: see `ask`. */
	| 'asking'
	/** Its command is checking it. */
	| 'checking'
	| 'failed'
	| 'idle'
	| 'ok'
	| 'running'
	| 'stopped';

/**
 * Why a step needs the person: a gate asks, the step is done only when the person
 * says so, or its agent ended its turn and never said how it went.
 */
export type StepAsk = 'confirm' | 'gate' | 'silent';

export interface StepRun {
	/** The agent that runs it, once it started. */
	agentId?: string;
	/** The pane its agent runs in, for a step in a tab. */
	paneId?: string;
	/** The run with no terminal its agent is, for a step with none. */
	runId?: string;
	/** How many times it failed. */
	fails: number;
	/** Why it is run again, when it is. */
	reason: string;
	status: StepStatus;
	/** What it delivered, or why it failed. */
	text: string;
	ask?: StepAsk;
	/** When it last started, in milliseconds. */
	startedAt?: number;
}

export interface FlowRun {
	flowId: string;
	/** What the person asked for. */
	goal: string;
	/** How many times it went back to an earlier step. */
	rounds: number;
	/** The stage it is at. */
	stage: number;
	status: 'done' | 'paused' | 'running' | 'stopped';
	steps: Record<string, StepRun>;
	/** What ends the flow is being checked, or waits for the person. */
	finishing?: 'asking' | 'checking';
	/** Why it waits or stopped, as a code the interface puts into words. */
	note?: RunNote;
}

/** Why a run waits for the person. */
export type RunNote =
	| 'broken'
	| 'finish'
	| 'gate'
	| 'interrupted'
	| 'loops'
	| 'notify'
	| 'rounds';

/** What happens to a run. */
export type FlowEvent =
	/** The person answers what a step asks. */
	| { stepId: string; ok: boolean; type: 'answer' }
	/** The agent of a step could not be started. */
	| { stepId: string; text: string; type: 'broken' }
	| { stepId: string; ok: boolean; output: string; type: 'checked' }
	/** The agent of a step ended its turn, or its process, with no verdict. */
	| { stepId: string; type: 'ended' }
	| { ok: boolean; output: string; type: 'finishChecked' }
	| { ok: boolean; type: 'finishAnswer' }
	/** The person asked the agent of a step for its verdict again. */
	| { stepId: string; type: 'nudged' }
	| { stepId: string; type: 'retry' }
	| { stepId: string; type: 'skip' }
	| { type: 'start' }
	| { type: 'stop' }
	| { stepId: string; type: 'timeout' }
	| { stepId: string; ok: boolean; text: string; type: 'verdict' };

/** What the interface is to do after an event. */
export type FlowAction =
	/** Run the command that checks a step. */
	| { stepId: string; type: 'check' }
	/** Run the command that ends the flow. */
	| { type: 'finishCheck' }
	/** End the agent of a step. */
	| { stepId: string; type: 'halt' }
	/** Start the agent of a step. */
	| { stepId: string; delivery: string; reason: string; type: 'launch' }
	/** Tell the person: a step needs them, or the flow ended. */
	| { stepId?: string; kind: 'asking' | 'done' | 'paused'; type: 'notify' };

const IDLE: StepRun = { fails: 0, reason: '', status: 'idle', text: '' };

/** The steps that are doing something an agent or a command has to end. */
const isBusy = ({ status }: StepRun) =>
	status === 'running' || status === 'checking';

/**
 * A run of a flow that has not started.
 *
 * @param flow - the flow
 * @param goal - what the person asks for
 *
 * @returns the run
 */
export const newRun = (flow: Flow, goal: string): FlowRun => ({
	flowId: flow.id,
	goal,
	rounds: 0,
	stage: 0,
	status: 'running',
	steps: {},
});

/**
 * How a step of a run is.
 *
 * @param run - the run
 * @param stepId - the step
 *
 * @returns its state; the one of a step that has not started when the run has none
 */
export const stepRun = (run: FlowRun | undefined, stepId: string): StepRun =>
	run?.steps[stepId] ?? IDLE;

/**
 * Whether a run is going on: the steps of its flow cannot be changed meanwhile.
 *
 * @param run - the run
 *
 * @returns true while it runs or waits
 */
export const isLive = (run: FlowRun | undefined) =>
	run?.status === 'running' || run?.status === 'paused';

/**
 * The steps of a run that wait for the person.
 *
 * @param flow - the flow
 * @param run - the run
 *
 * @returns those steps, in the order of the flow
 */
export const asking = (flow: Flow, run: FlowRun | undefined) =>
	isLive(run)
		? flow.stages
				.flatMap(({ steps }) => steps)
				.filter(({ id }) =>
					['asking', 'failed'].includes(stepRun(run, id).status),
				)
		: [];

/** A run being changed by one event: what it becomes and what is to be done. */
class Turn {
	/** A step said it is done: what makes it so is asked for. */
	claimed(step: FlowStep, text: string) {
		if (step.done === 'command' && step.check.trim()) {
			this.set(step.id, { ask: undefined, status: 'checking', text });
			this.actions.push({ stepId: step.id, type: 'check' });
		} else if (step.done === 'confirm') {
			this.set(step.id, { ask: 'confirm', status: 'asking', text });
			this.actions.push({
				stepId: step.id,
				kind: 'asking',
				type: 'notify',
			});
		} else this.passed(step, text);
	}

	/** What the stage before one delivered, a line for each of its steps. */
	delivery(stage: number) {
		return (this.flow.stages[stage - 1]?.steps ?? [])
			.map((step) => ({ step, text: this.step(step.id).text }))
			.filter(({ step, text }) => step.kind === 'agent' && text)
			.map(({ step, text }) => `${step.name}: ${text}`)
			.join('\n');
	}

	done() {
		this.run = {
			...this.run,
			finishing: undefined,
			note: undefined,
			status: 'done',
		};
		this.actions.push({ kind: 'done', type: 'notify' });
	}

	/** Starts a stage, or ends the flow when there is none left. */
	enter(stage: number) {
		const entered = this.flow.stages[stage];

		this.run = { ...this.run, note: undefined, stage, status: 'running' };

		if (!entered) {
			this.finish();

			return;
		}

		for (const step of entered.steps)
			if (step.kind === 'gate') {
				this.set(step.id, { ask: 'gate', status: 'asking', text: '' });
				this.actions.push({
					stepId: step.id,
					kind: 'asking',
					type: 'notify',
				});
			} else this.launch(step);
	}

	/** A step failed: it is run again, the flow goes back, or the person is told. */
	failed(step: FlowStep, text: string) {
		const fails = this.step(step.id).fails + 1;
		const stage = stageOf(this.flow, step.id);

		this.set(step.id, { ask: undefined, fails, status: 'failed', text });

		if (step.onFail === 'notify') {
			this.pause('notify', step.id);

			return;
		}

		if (fails >= Math.max(1, step.maxLoops)) {
			this.pause('loops', step.id);

			return;
		}

		if (step.onFail === 'retry') {
			this.set(step.id, { reason: text });
			this.launch(step);

			return;
		}

		const target = findStep(this.flow, step.backTo);
		const back = target ? stageOf(this.flow, target.id) : -1;

		if (!target || back < 0 || back >= stage) {
			this.pause('notify', step.id);

			return;
		}

		if (this.run.rounds >= Math.max(1, this.flow.maxRounds)) {
			this.pause('rounds', step.id);

			return;
		}

		this.halt(stage, step.id);

		// what was done from there on is done again; how many times each failed,
		// and why this one did, is kept
		for (const { steps } of this.flow.stages.slice(back, stage + 1))
			for (const { id } of steps) {
				// its agent, if it is still there, is of no use: a new one starts
				if (this.step(id).agentId)
					this.actions.push({ stepId: id, type: 'halt' });

				this.set(id, {
					agentId: undefined,
					paneId: undefined,
					runId: undefined,
					ask: undefined,
					reason: '',
					status: 'idle',
					...(id === step.id ? {} : { text: '' }),
				});
			}

		this.set(target.id, { reason: text });
		this.run = { ...this.run, rounds: this.run.rounds + 1 };
		this.enter(back);
	}

	finish() {
		if (this.flow.finish === 'command' && this.flow.finishCommand.trim()) {
			this.run = { ...this.run, finishing: 'checking' };
			this.actions.push({ type: 'finishCheck' });
		} else if (this.flow.finish === 'confirm') {
			this.run = { ...this.run, finishing: 'asking' };
			this.actions.push({ kind: 'asking', type: 'notify' });
		} else this.done();
	}

	/** Ends every agent and check of a stage but one. */
	halt(stage: number, but?: string) {
		for (const { id } of this.flow.stages[stage]?.steps ?? []) {
			const step = this.step(id);

			if (id === but || !(isBusy(step) || step.status === 'asking'))
				continue;
			if (step.agentId) this.actions.push({ stepId: id, type: 'halt' });

			this.set(id, { ask: undefined, status: 'stopped' });
		}
	}

	launch(step: FlowStep) {
		this.set(step.id, {
			agentId: undefined,
			paneId: undefined,
			runId: undefined,
			ask: undefined,
			startedAt: undefined,
			status: 'running',
			text: '',
		});
		this.actions.push({
			stepId: step.id,
			delivery: this.delivery(stageOf(this.flow, step.id)),
			reason: this.step(step.id).reason,
			type: 'launch',
		});
	}

	/** A step is done: the flow goes on when its stage lets it. */
	passed(step: FlowStep, text?: string) {
		const stage = stageOf(this.flow, step.id);
		const { join, steps } = this.flow.stages[stage]!;

		this.set(step.id, {
			ask: undefined,
			reason: '',
			status: 'ok',
			...(text === undefined ? {} : { text }),
		});

		if (stage !== this.run.stage) return;

		if (join === 'any') {
			this.halt(stage, step.id);
			this.enter(stage + 1);
		} else if (steps.every(({ id }) => this.step(id).status === 'ok'))
			this.enter(stage + 1);
		// the step that paused the flow was the last thing it waited for
		else if (
			this.run.status === 'paused' &&
			!steps.some(({ id }) => this.step(id).status === 'failed')
		)
			this.run = { ...this.run, note: undefined, status: 'running' };
	}

	/** Has the flow wait for the person, and says why. */
	pause(note: RunNote, stepId?: string) {
		this.run = { ...this.run, note, status: 'paused' };
		this.actions.push({ stepId, kind: 'paused', type: 'notify' });
	}

	set(stepId: string, change: Partial<StepRun>) {
		this.run.steps[stepId] = { ...this.step(stepId), ...change };
	}

	step(stepId: string) {
		return stepRun(this.run, stepId);
	}

	constructor(
		private readonly flow: Flow,
		run: FlowRun,
	) {
		this.run = { ...run, steps: { ...run.steps } };
	}

	readonly actions: FlowAction[] = [];

	run: FlowRun;
}

/**
 * What an event makes of a run, and what the interface is to do about it. It
 * changes nothing itself: the same run and event always give the same answer.
 *
 * @param flow - the flow that is run
 * @param run - the run
 * @param event - what happened
 *
 * @returns the run after it, and what is to be done
 */

export const advance = (
	flow: Flow,
	run: FlowRun,
	event: FlowEvent,
): { actions: FlowAction[]; run: FlowRun } => {
	const turn = new Turn(flow, run);
	const result = () => ({ actions: turn.actions, run: turn.run });

	if (event.type === 'start') {
		turn.enter(0);

		return result();
	}

	// a run that ended hears nothing more
	if (!isLive(run)) return { actions: [], run };

	if (event.type === 'stop') {
		for (const [stage] of flow.stages.entries()) turn.halt(stage);

		turn.run = { ...turn.run, finishing: undefined, status: 'stopped' };

		return result();
	}

	if (event.type === 'finishChecked' || event.type === 'finishAnswer') {
		if (!run.finishing) return { actions: [], run };
		if (event.ok) turn.done();
		else {
			turn.run = { ...turn.run, finishing: undefined };
			turn.pause('finish');
		}

		return result();
	}

	const step = findStep(flow, event.stepId);

	if (!step) return { actions: [], run };

	const { ask, status } = turn.step(step.id);

	switch (event.type) {
		case 'verdict':
			// only a step that is at work, or was asked for its verdict, gives one
			if (status !== 'running' && ask !== 'silent') break;
			if (event.ok) turn.claimed(step, event.text);
			else turn.failed(step, event.text);
			break;
		case 'checked':
			if (status !== 'checking') break;
			if (event.ok) turn.passed(step);
			else turn.failed(step, event.output);
			break;
		case 'ended':
			if (status !== 'running') break;

			turn.set(step.id, { ask: 'silent', status: 'asking' });
			turn.actions.push({
				stepId: step.id,
				kind: 'asking',
				type: 'notify',
			});
			break;
		case 'nudged':
			if (ask === 'silent')
				turn.set(step.id, { ask: undefined, status: 'running' });
			break;
		case 'timeout':
			if (!isBusy(turn.step(step.id))) break;
			if (turn.step(step.id).agentId)
				turn.actions.push({ stepId: step.id, type: 'halt' });

			turn.failed(step, 'timeout');
			break;
		case 'broken':
			if (status !== 'running') break;

			turn.set(step.id, { status: 'failed', text: event.text });
			turn.pause('broken', step.id);
			break;
		case 'answer':
			if (status !== 'asking') break;
			if (ask === 'gate') {
				if (event.ok) turn.passed(step, '');
				else turn.pause('gate', step.id);
			} else if (!event.ok) turn.failed(step, turn.step(step.id).text);
			else if (ask === 'silent')
				turn.claimed(step, turn.step(step.id).text);
			else turn.passed(step);
			break;
		case 'retry':
			if (!['asking', 'failed', 'stopped'].includes(status)) break;
			if (turn.step(step.id).agentId)
				turn.actions.push({ stepId: step.id, type: 'halt' });

			turn.run = { ...turn.run, note: undefined, status: 'running' };
			turn.launch(step);
			break;
		case 'skip':
			if (status === 'ok' || status === 'idle') break;
			if (turn.step(step.id).agentId && isBusy(turn.step(step.id)))
				turn.actions.push({ stepId: step.id, type: 'halt' });

			turn.passed(step, '');
			break;
	}

	return result();
};

/**
 * A run as it is found when the app starts again: what was at work is not any
 * more, and the person is told.
 *
 * @param run - the run that was kept
 *
 * @returns the run as it is now
 */
export const interrupted = (run: FlowRun): FlowRun =>
	isLive(run)
		? {
				...run,
				finishing: undefined,
				note: 'interrupted',
				status: 'stopped',
				steps: Object.fromEntries(
					Object.entries(run.steps).map(([id, step]) => [
						id,
						isBusy(step) || step.status === 'asking'
							? { ...step, ask: undefined, status: 'stopped' }
							: step,
					]),
				),
			}
		: run;
