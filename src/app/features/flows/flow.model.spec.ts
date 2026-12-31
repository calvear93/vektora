import { describe, expect, test } from 'vitest';
import { developmentFlow as template } from './flow-templates.ts';
import { type ProviderProfile } from '../../ipc/ipc.model.ts';
import {
	addStep,
	earlierSteps,
	editsTogether,
	fill,
	flowProblem,
	moveStep,
	newFlow,
	newStep,
	removeStep,
	stageOf,
	stepLaunch,
	stepsOf,
	updateStep,
	VERDICT_INSTRUCTIONS,
} from './flow.model.ts';

const TEXTS = {
	approve: 'Your approval',
	approveQuestion: 'Open the pull request?',
	developer: 'Developer',
	name: 'Development with PR',
	openPr: 'Open the PR',
	reviewer: 'Reviewer',
	security: 'Security',
	tester: 'Tester',
};

const developmentFlow = (folder?: string) =>
	template({ development: TEXTS } as Parameters<typeof template>[0], folder);

const VALUES = {
	delivery: 'Developer: login added',
	folder: 'C:/repo',
	goal: 'a login',
	reason: '',
	round: 2,
};

const names = (flow: ReturnType<typeof newFlow>) =>
	flow.stages.map(({ steps }) => steps.map(({ name }) => name).join('+'));

describe('a flow', () => {
	test('the template has two agents at the same time and goes back to who wrote the change', () => {
		const flow = developmentFlow('C:/repo');
		const [developer] = stepsOf(flow);

		expect(names(flow)).toStrictEqual([
			'Developer',
			'Tester+Security',
			'Your approval',
			'Open the PR',
			'Reviewer',
		]);
		expect(
			stepsOf(flow)
				.filter(({ onFail }) => onFail === 'back')
				.map(({ backTo }) => backTo),
		).toStrictEqual([developer!.id, developer!.id, developer!.id]);
		expect(flowProblem(flow)).toBeUndefined();
	});

	test('a step is added beside the steps of a stage, or in a stage of its own', () => {
		const flow = developmentFlow();
		const docs = newStep({ name: 'Docs' });
		const beside = addStep(flow, docs, { stage: 4 });

		expect(names(beside).at(-1)).toBe('Reviewer+Docs');
		expect(names(addStep(flow, docs, { before: 1 }))[1]).toBe('Docs');
		expect(names(addStep(flow, docs, { before: 99 })).at(-1)).toBe('Docs');
		// a new step takes a colour no other has
		expect(stepsOf(beside).at(-1)!.color).toBe('pink');
	});

	test('a step moves to another stage, and a stage left empty goes', () => {
		const flow = developmentFlow();
		const security = stepsOf(flow)[2]!;
		const reviewer = stepsOf(flow).at(-1)!;

		expect(names(moveStep(flow, security.id, { stage: 0 }))).toStrictEqual([
			'Developer+Security',
			'Tester',
			'Your approval',
			'Open the PR',
			'Reviewer',
		]);
		// the place is told by the stages as they are before the step moves
		expect(names(moveStep(flow, reviewer.id, { before: 3 }))).toStrictEqual(
			[
				'Developer',
				'Tester+Security',
				'Your approval',
				'Reviewer',
				'Open the PR',
			],
		);
		expect(moveStep(flow, 'nothing', { stage: 0 })).toBe(flow);
	});

	test('a step that cannot go back where it was told tells the person instead', () => {
		const flow = developmentFlow();
		const [developer, tester] = stepsOf(flow);
		const without = removeStep(flow, developer!.id);

		expect(names(without)[0]).toBe('Tester+Security');
		expect(
			stepsOf(without).map(({ backTo, onFail }) => [onFail, backTo]),
		).toStrictEqual([
			['notify', ''],
			['notify', ''],
			['notify', ''],
			['retry', ''],
			['notify', ''],
		]);
		// moved before the step it went back to, it cannot go back to it either
		expect(
			stepsOf(moveStep(flow, tester!.id, { before: 0 }))[0]!.onFail,
		).toBe('notify');
		expect(
			earlierSteps(flow, stepsOf(flow).at(-1)!.id).map(
				({ name }) => name,
			),
		).toStrictEqual(['Developer', 'Tester', 'Security', 'Open the PR']);
	});

	test('a step is changed, and the stage it is in is told', () => {
		const flow = developmentFlow();
		const tester = stepsOf(flow)[1]!;
		const changed = updateStep(flow, tester.id, { model: 'haiku' });

		expect(stepsOf(changed)[1]!.model).toBe('haiku');
		expect(stageOf(changed, tester.id)).toBe(1);
		expect(stageOf(changed, 'nothing')).toBe(-1);
	});

	test('the names of a text are replaced, and other braces are left', () => {
		expect(
			fill('Do {goal} in {folder}, round {round}. {other} {}', VALUES),
		).toBe('Do a login in C:/repo, round 2. {other} {}');
	});

	test('a step takes the choices of its flow where it makes none', () => {
		const flow = newFlow({
			effort: 'low',
			folder: 'C:/repo',
			model: 'sonnet',
		});
		const step = newStep({
			allowedTools: ['Read'],
			instructions: 'Never push. Goal: {goal}',
			model: 'haiku',
			name: 'Tester',
			permissionMode: 'plan',
			prompt: '/test {goal}',
		});
		const claude = { instructionsArgs: ['--x'] } as ProviderProfile;
		const launch = stepLaunch(flow, step, VALUES, claude);

		expect(launch).toStrictEqual({
			prompt: '/test a login',
			step: {
				effort: 'low',
				folder: 'C:/repo',
				instructions: `Never push. Goal: a login\n\n${VERDICT_INSTRUCTIONS}`,
				model: 'haiku',
				permissionMode: 'plan',
				title: 'Tester',
				tools: ['Read'],
			},
		});
	});

	test('a tool with no argument for instructions is told them in the prompt', () => {
		const step = newStep({ instructions: 'Be brief.', prompt: 'Test it' });
		const launch = stepLaunch(newFlow(), step, VALUES, undefined);

		expect(launch.step.instructions).toBe('');
		expect(launch.prompt).toBe(
			`Test it\n\nBe brief.\n\n${VERDICT_INSTRUCTIONS}`,
		);
	});

	test('two agents that may edit at the same time are told apart from those that only read', () => {
		const flow = developmentFlow();

		// neither the tester nor security edits unasked
		expect(editsTogether(flow.stages[1]!)).toBe(false);
		expect(
			editsTogether({
				join: 'all',
				steps: [
					newStep({ permissionMode: 'acceptEdits' }),
					newStep({ permissionMode: 'acceptEdits' }),
				],
			}),
		).toBe(true);
	});

	test('what a flow lacks to be started is told', () => {
		expect(flowProblem(newFlow())).toBe('empty');
		expect(flowProblem(developmentFlow())).toBe('folder');
		expect(
			flowProblem(
				newFlow({
					folder: 'C:/repo',
					stages: [{ join: 'all', steps: [newStep()] }],
				}),
			),
		).toBe('prompt');
	});
});
