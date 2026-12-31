import { describe, expect, test } from 'vitest';
import { type Flow, type FlowStep } from '../../ipc/ipc.model.ts';
import {
	advance,
	asking,
	type FlowAction,
	type FlowEvent,
	type FlowRun,
	interrupted,
	isLive,
	newRun,
	stepRun,
} from './flow-run.model.ts';
import { newFlow, newStep } from './flow.model.ts';

const step = (id: string, change: Partial<FlowStep> = {}) =>
	newStep({ id, name: id, prompt: 'work', ...change });

/** dev → (test ∥ sec) → gate → pr; test and sec go back to dev. */
const FLOW = newFlow({
	id: 'flow',
	folder: 'C:/repo',
	stages: [
		{ join: 'all', steps: [step('dev')] },
		{
			join: 'all',
			steps: [
				step('test', { backTo: 'dev', onFail: 'back' }),
				step('sec', { backTo: 'dev', onFail: 'back' }),
			],
		},
		{ join: 'all', steps: [step('gate', { kind: 'gate' })] },
		{ join: 'all', steps: [step('pr', { maxLoops: 2, onFail: 'retry' })] },
	],
});

/** Plays events one after the other, and keeps what was asked to be done. */
const play = (flow: Flow, events: FlowEvent[], from?: FlowRun) => {
	let run = from ?? newRun(flow, 'a login');
	const actions: FlowAction[] = [];

	for (const event of events) {
		const next = advance(flow, run, event);

		run = next.run;
		actions.push(...next.actions);
	}

	return { actions, run };
};

const ok = (stepId: string, text = `${stepId} done`): FlowEvent => ({
	stepId,
	ok: true,
	text,
	type: 'verdict',
});
const fail = (stepId: string, text = `${stepId} fails`): FlowEvent => ({
	stepId,
	ok: false,
	text,
	type: 'verdict',
});
const statuses = (run: FlowRun, flow = FLOW) =>
	Object.fromEntries(
		flow.stages
			.flatMap(({ steps }) => steps)
			.map(({ id }) => [id, stepRun(run, id).status]),
	);
const launched = (actions: FlowAction[]) =>
	actions.filter((action) => action.type === 'launch');

describe('the run of a flow', () => {
	test('a stage starts its agents together, and the next one waits for them all', () => {
		const first = play(FLOW, [{ type: 'start' }, ok('dev')]);

		expect(
			launched(first.actions).map(({ stepId }) => stepId),
		).toStrictEqual(['dev', 'test', 'sec']);
		// what the stage before delivered is handed to both
		expect(launched(first.actions)[1]).toMatchObject({
			delivery: 'dev: dev done',
			reason: '',
		});

		const one = play(FLOW, [ok('test')], first.run);

		expect(statuses(one.run)).toMatchObject({
			gate: 'idle',
			sec: 'running',
			test: 'ok',
		});

		const both = play(FLOW, [ok('sec')], one.run);

		// the gate asks the person, and nothing runs until they answer
		expect(statuses(both.run).gate).toBe('asking');
		expect(both.actions).toStrictEqual([
			{ stepId: 'gate', kind: 'asking', type: 'notify' },
		]);
		expect(asking(FLOW, both.run).map(({ id }) => id)).toStrictEqual([
			'gate',
		]);
	});

	test('the person answers a gate: yes goes on, not yet has the flow wait', () => {
		const atGate = play(FLOW, [
			{ type: 'start' },
			ok('dev'),
			ok('test'),
			ok('sec'),
		]).run;
		const later = play(
			FLOW,
			[{ stepId: 'gate', ok: false, type: 'answer' }],
			atGate,
		).run;

		expect(later).toMatchObject({ note: 'gate', status: 'paused' });
		expect(stepRun(later, 'gate').status).toBe('asking');

		const approved = play(
			FLOW,
			[{ stepId: 'gate', ok: true, type: 'answer' }, ok('pr', 'PR 12')],
			later,
		);

		expect(approved.run.status).toBe('done');
		expect(approved.actions.at(-1)).toStrictEqual({
			kind: 'done',
			type: 'notify',
		});
		expect(isLive(approved.run)).toBe(false);
	});

	test('a step that fails sends the flow back with why, and ends what ran beside it', () => {
		const back = play(FLOW, [
			{ type: 'start' },
			ok('dev'),
			fail('test', 'two tests fail'),
		]);

		expect(back.run).toMatchObject({ rounds: 1, stage: 0 });
		expect(statuses(back.run)).toMatchObject({
			dev: 'running',
			sec: 'idle',
			test: 'idle',
		});
		// the agent of security had not started here: there is none to end
		expect(back.actions.at(-1)).toStrictEqual({
			stepId: 'dev',
			delivery: '',
			reason: 'two tests fail',
			type: 'launch',
		});
		// how many times it failed, and why, is kept for the person
		expect(stepRun(back.run, 'test')).toMatchObject({
			fails: 1,
			text: 'two tests fail',
		});

		const again = play(FLOW, [ok('dev', 'fixed')], back.run);

		expect(
			launched(again.actions).map(({ stepId }) => stepId),
		).toStrictEqual(['test', 'sec']);
		expect(stepRun(again.run, 'dev').reason).toBe('');
	});

	test('the agent beside a step that sends the flow back is ended', () => {
		const started = play(FLOW, [{ type: 'start' }, ok('dev')]).run;
		const running: FlowRun = {
			...started,
			steps: {
				...started.steps,
				sec: { ...started.steps.sec!, agentId: 'a2' },
			},
		};

		expect(play(FLOW, [fail('test')], running).actions[0]).toStrictEqual({
			stepId: 'sec',
			type: 'halt',
		});
	});

	test('a flow goes back only so many times, and a step fails only so many', () => {
		const flow = { ...FLOW, maxRounds: 1 };
		const twice = play(flow, [
			{ type: 'start' },
			ok('dev'),
			fail('test'),
			ok('dev'),
			fail('sec'),
		]);

		expect(twice.run).toMatchObject({ note: 'rounds', status: 'paused' });
		expect(stepRun(twice.run, 'sec').status).toBe('failed');

		const loops = play(FLOW, [
			{ type: 'start' },
			ok('dev'),
			fail('test'),
			ok('dev'),
			fail('test'),
			ok('dev'),
			fail('test'),
		]);

		// three failures of the same step: the person decides
		expect(loops.run).toMatchObject({ note: 'loops', rounds: 2 });
		expect(stepRun(loops.run, 'test').fails).toBe(3);
	});

	test('a step that is tried again starts with why it failed', () => {
		const atPr = play(FLOW, [
			{ type: 'start' },
			ok('dev'),
			ok('test'),
			ok('sec'),
			{ stepId: 'gate', ok: true, type: 'answer' },
		]).run;
		const retried = play(FLOW, [fail('pr', 'no remote')], atPr);

		expect(retried.actions).toStrictEqual([
			{
				stepId: 'pr',
				delivery: '',
				reason: 'no remote',
				type: 'launch',
			},
		]);

		const stuck = play(FLOW, [fail('pr', 'still none')], retried.run);

		expect(stuck.run).toMatchObject({ note: 'loops', status: 'paused' });
		// the person has it tried once more, or goes on without it
		expect(
			play(FLOW, [{ stepId: 'pr', type: 'retry' }], stuck.run).run.status,
		).toBe('running');
		expect(
			play(FLOW, [{ stepId: 'pr', type: 'skip' }], stuck.run).run.status,
		).toBe('done');
	});

	test('a stage that goes on with any of its steps ends the others', () => {
		const flow = newFlow({
			stages: [
				{ join: 'any', steps: [step('a'), step('b')] },
				{ join: 'all', steps: [step('c')] },
			],
		});
		const started = play(flow, [{ type: 'start' }]).run;
		const withAgents: FlowRun = {
			...started,
			steps: {
				a: { ...started.steps.a!, agentId: 'a1' },
				b: { ...started.steps.b!, agentId: 'b1' },
			},
		};
		const first = play(flow, [ok('a')], withAgents);

		expect(first.actions).toStrictEqual([
			{ stepId: 'b', type: 'halt' },
			{ stepId: 'c', delivery: 'a: a done', reason: '', type: 'launch' },
		]);
		expect(statuses(first.run, flow)).toStrictEqual({
			a: 'ok',
			b: 'stopped',
			c: 'running',
		});
		// what the one that was ended says afterwards is not heard
		expect(play(flow, [fail('b')], first.run).run).toStrictEqual(first.run);
	});

	test('a step is done when its command says so, not when its agent does', () => {
		const flow = newFlow({
			stages: [
				{
					join: 'all',
					steps: [
						step('test', {
							check: 'bun run test',
							done: 'command',
							onFail: 'retry',
						}),
					],
				},
			],
		});
		const claimed = play(flow, [{ type: 'start' }, ok('test', 'all pass')]);

		expect(stepRun(claimed.run, 'test').status).toBe('checking');
		expect(claimed.actions.at(-1)).toStrictEqual({
			stepId: 'test',
			type: 'check',
		});

		const wrong = play(
			flow,
			[
				{
					stepId: 'test',
					ok: false,
					output: '1 failed',
					type: 'checked',
				},
			],
			claimed.run,
		);

		expect(wrong.actions).toStrictEqual([
			{
				stepId: 'test',
				delivery: '',
				reason: '1 failed',
				type: 'launch',
			},
		]);
		expect(
			play(
				flow,
				[{ stepId: 'test', ok: true, output: '', type: 'checked' }],
				claimed.run,
			).run,
		).toMatchObject({ status: 'done' });
		// what the agent delivered is kept through the check
		expect(
			stepRun(
				play(
					flow,
					[{ stepId: 'test', ok: true, output: '', type: 'checked' }],
					claimed.run,
				).run,
				'test',
			).text,
		).toBe('all pass');
	});

	test('a step the person confirms waits for them, and one that says nothing asks', () => {
		const flow = newFlow({
			stages: [
				{ join: 'all', steps: [step('a', { done: 'confirm' })] },
				{ join: 'all', steps: [step('b')] },
			],
		});
		const claimed = play(flow, [{ type: 'start' }, ok('a')]);

		expect(stepRun(claimed.run, 'a')).toMatchObject({
			ask: 'confirm',
			status: 'asking',
		});

		const confirmed = play(
			flow,
			[{ stepId: 'a', ok: true, type: 'answer' }],
			claimed.run,
		).run;

		expect(stepRun(confirmed, 'b').status).toBe('running');

		// its agent ends its turn without a word: the person is asked
		const silent = play(flow, [{ stepId: 'b', type: 'ended' }], confirmed);

		expect(stepRun(silent.run, 'b')).toMatchObject({
			ask: 'silent',
			status: 'asking',
		});
		// asked again, it is at work; and its verdict is heard even before that
		expect(
			stepRun(
				play(flow, [{ stepId: 'b', type: 'nudged' }], silent.run).run,
				'b',
			).status,
		).toBe('running');
		expect(play(flow, [ok('b')], silent.run).run.status).toBe('done');
		expect(
			play(flow, [{ stepId: 'b', ok: true, type: 'answer' }], silent.run)
				.run.status,
		).toBe('done');
		expect(
			play(flow, [{ stepId: 'b', ok: false, type: 'answer' }], silent.run)
				.run,
		).toMatchObject({ note: 'notify', status: 'paused' });
	});

	test('what ends a flow is a command or the person, when it says so', () => {
		const flow = newFlow({
			finish: 'command',
			finishCommand: 'bun run build',
			stages: [{ join: 'all', steps: [step('a')] }],
		});
		const last = play(flow, [{ type: 'start' }, ok('a')]);

		expect(last.run).toMatchObject({
			finishing: 'checking',
			status: 'running',
		});
		expect(last.actions.at(-1)).toStrictEqual({ type: 'finishCheck' });
		expect(
			play(
				flow,
				[{ ok: false, output: 'no', type: 'finishChecked' }],
				last.run,
			).run,
		).toMatchObject({ note: 'finish', status: 'paused' });
		expect(
			play(
				flow,
				[{ ok: true, output: '', type: 'finishChecked' }],
				last.run,
			).run.status,
		).toBe('done');

		const asked = play({ ...flow, finish: 'confirm' }, [
			{ type: 'start' },
			ok('a'),
		]);

		expect(asked.run.finishing).toBe('asking');
		expect(
			play(
				{ ...flow, finish: 'confirm' },
				[{ ok: true, type: 'finishAnswer' }],
				asked.run,
			).run.status,
		).toBe('done');
	});

	test('a step that takes too long, or cannot start, is told', () => {
		const started = play(FLOW, [{ type: 'start' }]).run;
		const late = play(FLOW, [{ stepId: 'dev', type: 'timeout' }], {
			...started,
			steps: { dev: { ...started.steps.dev!, agentId: 'a1' } },
		});

		expect(late.actions[0]).toStrictEqual({ stepId: 'dev', type: 'halt' });
		expect(late.run).toMatchObject({ note: 'notify', status: 'paused' });
		expect(stepRun(late.run, 'dev').text).toBe('timeout');

		const broken = play(
			FLOW,
			[
				{
					stepId: 'dev',
					text: 'claude is not installed',
					type: 'broken',
				},
			],
			started,
		).run;

		expect(broken).toMatchObject({ note: 'broken', status: 'paused' });
		expect(stepRun(broken, 'dev')).toMatchObject({
			fails: 0,
			status: 'failed',
		});
	});

	test('stopping ends what runs, and a stopped run hears nothing more', () => {
		const started = play(FLOW, [{ type: 'start' }]).run;
		const stopped = play(FLOW, [{ type: 'stop' }], {
			...started,
			steps: { dev: { ...started.steps.dev!, agentId: 'a1' } },
		});

		expect(stopped.actions).toStrictEqual([
			{ stepId: 'dev', type: 'halt' },
		]);
		expect(stopped.run.status).toBe('stopped');
		expect(play(FLOW, [ok('dev')], stopped.run).run).toStrictEqual(
			stopped.run,
		);
		expect(play(FLOW, [ok('nothing')], started).run).toStrictEqual(started);
	});

	test('a run found when the app starts again is told as cut short', () => {
		const started = play(FLOW, [{ type: 'start' }]).run;

		expect(interrupted(started)).toMatchObject({
			note: 'interrupted',
			status: 'stopped',
			steps: { dev: { status: 'stopped' } },
		});

		const done = { ...started, status: 'done' as const };

		expect(interrupted(done)).toBe(done);
	});
});
