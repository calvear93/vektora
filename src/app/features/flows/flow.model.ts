import {
	type Flow,
	type FlowStage,
	type FlowStep,
	type ProviderProfile,
	type StepRequest,
} from '../../ipc/ipc.model.ts';

/** What `{name}` in the prompt or the instructions of a step is replaced by. */
export interface StepValues {
	/** What the stage before delivered. */
	delivery: string;
	folder: string;
	/** What the person asked the flow for. */
	goal: string;
	/** Why the step is run again, when it is. */
	reason: string;
	/** Which time around the flow is, from 1. */
	round: number;
}

/** The names a step can use, in the order they are offered. */
export const STEP_VARIABLES = [
	'goal',
	'folder',
	'delivery',
	'reason',
	'round',
] as const;

/** The colours of the avatars of steps, in the order new steps take them. */
const COLORS = ['blue', 'green', 'purple', 'orange', 'pink', 'graphite'];

/**
 * A step with what is usual for its kind.
 *
 * @param step - what it is given
 *
 * @returns the step
 */
export const newStep = (step: Partial<FlowStep> = {}): FlowStep => ({
	id: crypto.randomUUID(),
	providerId: '',
	allowedTools: [],
	backTo: '',
	check: '',
	color: 'blue',
	done: 'agent',
	effort: '',
	harness: '',
	instructions: '',
	kind: 'agent',
	maxLoops: 3,
	model: '',
	name: '',
	onFail: 'notify',
	permissionMode: '',
	prompt: '',
	question: '',
	runIn: 'tab',
	timeoutMinutes: 30,
	...step,
});

/**
 * A flow with nothing in it.
 *
 * @param flow - what it is given
 *
 * @returns the flow
 */
export const newFlow = (flow: Partial<Flow> = {}): Flow => ({
	id: crypto.randomUUID(),
	providerId: '',
	effort: '',
	finish: 'steps',
	finishCommand: '',
	folder: '',
	maxRounds: 6,
	model: '',
	name: '',
	stages: [],
	...flow,
});

/**
 * Every step of a flow, in the order of its stages.
 *
 * @param flow - the flow
 *
 * @returns its steps
 */
export const stepsOf = (flow: Flow) =>
	flow.stages.flatMap(({ steps }) => steps);

/**
 * A step of a flow.
 *
 * @param flow - the flow
 * @param stepId - the step
 *
 * @returns the step, when the flow has it
 */
export const findStep = (flow: Flow, stepId: string) =>
	stepsOf(flow).find(({ id }) => id === stepId);

/**
 * The stage a step is in.
 *
 * @param flow - the flow
 * @param stepId - the step
 *
 * @returns its place among the stages; -1 when the flow has no such step
 */
export const stageOf = (flow: Flow, stepId: string) =>
	flow.stages.findIndex(({ steps }) => steps.some(({ id }) => id === stepId));

/**
 * The steps a step can send the flow back to: the agents of the stages before its
 * own.
 *
 * @param flow - the flow
 * @param stepId - the step
 *
 * @returns those steps
 */
export const earlierSteps = (flow: Flow, stepId: string) =>
	flow.stages
		.slice(0, Math.max(0, stageOf(flow, stepId)))
		.flatMap(({ steps }) => steps)
		.filter(({ kind }) => kind === 'agent');

/**
 * A flow as it can be run: no stage is empty, and no step goes back to a step that
 * is not before it (it tells the person instead).
 *
 * @param flow - the flow
 *
 * @returns the flow, tidied
 */
export const tidy = (flow: Flow): Flow => {
	const stages = flow.stages.filter(({ steps }) => steps.length > 0);
	const tidied = { ...flow, stages };

	return {
		...tidied,
		stages: stages.map((stage) => ({
			...stage,
			steps: stage.steps.map((step) =>
				step.onFail === 'back' &&
				!earlierSteps(tidied, step.id).some(
					({ id }) => id === step.backTo,
				)
					? { ...step, backTo: '', onFail: 'notify' as const }
					: step,
			),
		})),
	};
};

/** Where a step is put: beside the steps of a stage, or in a stage of its own. */
export type StepPlace =
	/** Before the stage at this place; after the last one when it is past it. */
	{ before: number } | { stage: number };

const withoutStep = (stages: FlowStage[], stepId: string) =>
	stages.map((stage) => ({
		...stage,
		steps: stage.steps.filter(({ id }) => id !== stepId),
	}));

const placed = (stages: FlowStage[], step: FlowStep, place: StepPlace) =>
	'stage' in place
		? stages.map((stage, index) =>
				index === place.stage
					? { ...stage, steps: [...stage.steps, step] }
					: stage,
			)
		: stages.toSpliced(place.before, 0, { join: 'all', steps: [step] });

/**
 * Adds a step to a flow.
 *
 * @param flow - the flow
 * @param step - the step
 * @param place - where it goes
 *
 * @returns the flow with the step
 */
export const addStep = (flow: Flow, step: FlowStep, place: StepPlace): Flow => {
	const used = new Set(stepsOf(flow).map(({ color }) => color));
	const color =
		step.color && step.kind === 'gate'
			? step.color
			: (COLORS.find((one) => !used.has(one)) ?? step.color);

	return tidy({
		...flow,
		stages: placed(flow.stages, { ...step, color }, place),
	});
};

/**
 * Moves a step of a flow somewhere else in it.
 *
 * @param flow - the flow
 * @param stepId - the step
 * @param place - where it goes, told by the stages as they are before it moves
 *
 * @returns the flow with the step there
 */
export const moveStep = (
	flow: Flow,
	stepId: string,
	place: StepPlace,
): Flow => {
	const step = findStep(flow, stepId);

	if (!step) return flow;

	// its own stage keeps its place while it is empty, so that `place` still names
	// the stage the person pointed at
	return tidy({
		...flow,
		stages: placed(withoutStep(flow.stages, stepId), step, place),
	});
};

/**
 * Takes a step out of a flow. The steps that went back to it tell the person
 * instead.
 *
 * @param flow - the flow
 * @param stepId - the step
 *
 * @returns the flow without it
 */
export const removeStep = (flow: Flow, stepId: string): Flow =>
	tidy({ ...flow, stages: withoutStep(flow.stages, stepId) });

/**
 * Changes a step of a flow.
 *
 * @param flow - the flow
 * @param stepId - the step
 * @param change - what changes
 *
 * @returns the flow with the step changed
 */
export const updateStep = (
	flow: Flow,
	stepId: string,
	change: Partial<FlowStep>,
): Flow =>
	tidy({
		...flow,
		stages: flow.stages.map((stage) => ({
			...stage,
			steps: stage.steps.map((step) =>
				step.id === stepId ? { ...step, ...change } : step,
			),
		})),
	});

/**
 * Replaces the names a step can use (`{goal}`) in a text; any other braces are left
 * as they are.
 *
 * @param text - the text
 * @param values - what the names stand for
 *
 * @returns the text with its names replaced
 */
export const fill = (text: string, values: StepValues) =>
	text.replaceAll(/\{(?<name>\w+)\}/gu, (whole, name: string) =>
		STEP_VARIABLES.includes(name as (typeof STEP_VARIABLES)[number])
			? String(values[name as keyof StepValues])
			: whole,
	);

/**
 * Whether a tool can be told something a step asks of it.
 *
 * @param provider - the tool
 * @param what - what is asked
 *
 * @returns true when it has arguments for it
 */
export const providerTakes = (
	provider: ProviderProfile | undefined,
	what: 'effort' | 'instructions' | 'model' | 'tools',
) => (provider?.[`${what}Args`]?.length ?? 0) > 0;

/**
 * What an agent is told so that the flow learns how its step went. The command is
 * written the one way the core lets a step run unasked (`VERDICT_TOOL` there).
 */
export const VERDICT_INSTRUCTIONS = [
	'You are one step of a flow that other agents continue.',
	'When this step is finished, tell how it went by running exactly one command in the shell, alone on its line, and then stop.',
	"If it went well: vektora-cli flow done --ok --summary 'ONE LINE: what you did and what the next agent needs'.",
	"If it could not be done: vektora-cli flow done --fail 'ONE LINE: why, or what must be fixed'.",
	'Only if vektora-cli is not found, the program is the one the variable VEKTORA_CLI of the environment names.',
	'Do not run either command before the work is finished.',
	'That command is always allowed, also in plan mode and when nothing else may be run: it changes no file, it is how the flow goes on. Never end your turn without it.',
].join(' ');

/**
 * What the agent of a step is started with: its prompt, and what is asked of its
 * session. The step takes the choices of its flow where it makes none. What its
 * tool has no argument for (instructions of its own) is said in the prompt instead,
 * so that no agent misses how to tell that it is done.
 *
 * @param flow - the flow
 * @param step - the step
 * @param values - what the names of its texts stand for
 * @param provider - the tool it runs with
 *
 * @returns the prompt and the request
 */
export const stepLaunch = (
	flow: Flow,
	step: FlowStep,
	values: StepValues,
	provider: ProviderProfile | undefined,
): { prompt: string; step: StepRequest } => {
	const instructions = [
		fill(step.instructions, values).trim(),
		VERDICT_INSTRUCTIONS,
	]
		.filter(Boolean)
		.join('\n\n');
	// a step that is run again is told why, whether or not its prompt asks for it
	const again =
		values.reason && !step.prompt.includes('{reason}')
			? `\n\nThe last attempt failed: ${values.reason}`
			: '';
	const prompt = `${fill(step.prompt, values).trim()}${again}`;
	const takes = providerTakes(provider, 'instructions');

	return {
		prompt: takes ? prompt : `${prompt}\n\n${instructions}`,
		step: {
			effort: step.effort || flow.effort,
			folder: flow.folder,
			instructions: takes ? instructions : '',
			model: step.model || flow.model,
			permissionMode: step.permissionMode,
			title: step.name,
			tools: step.allowedTools,
		},
	};
};

/**
 * Whether the steps of a stage could change the same files at the same time: more
 * than one of its agents may edit.
 *
 * @param stage - the stage
 *
 * @returns true when they could
 */
export const editsTogether = (stage: FlowStage) =>
	stage.steps.filter(
		({ kind, permissionMode }) =>
			kind === 'agent' && permissionMode === 'acceptEdits',
	).length > 1;

/**
 * Why a flow cannot be started; nothing when it can.
 *
 * @param flow - the flow
 *
 * @returns what is missing
 */
export const flowProblem = (
	flow: Flow,
): 'empty' | 'folder' | 'prompt' | undefined => {
	if (stepsOf(flow).length === 0) return 'empty';
	if (!flow.folder.trim()) return 'folder';

	return stepsOf(flow).some(
		({ kind, prompt }) => kind === 'agent' && !prompt.trim(),
	)
		? 'prompt'
		: undefined;
};

/**
 * What a step is run with, as a person reads it: the program and what the step
 * asks of it. Only what its tool has an argument for is shown.
 *
 * @param flow - the flow
 * @param step - the step
 * @param provider - the tool it runs with
 *
 * @returns the line
 */
export const stepPreview = (
	flow: Flow,
	step: FlowStep,
	provider: ProviderProfile | undefined,
) => {
	const model = step.model || flow.model;
	const effort = step.effort || flow.effort;

	return [
		provider?.command ?? '',
		model && providerTakes(provider, 'model') ? `--model ${model}` : '',
		effort && providerTakes(provider, 'effort') ? `--effort ${effort}` : '',
		step.permissionMode || provider?.askMode
			? `--permission-mode ${step.permissionMode || provider?.askMode}`
			: '',
		step.allowedTools.length > 0 && providerTakes(provider, 'tools')
			? `--allowedTools ${step.allowedTools.join(',')}`
			: '',
		`"${step.prompt.trim().split('\n')[0] ?? ''}"`,
	]
		.filter(Boolean)
		.join(' ');
};
