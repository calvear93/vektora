import { describe, expect, test } from 'vitest';
import { type ProviderProfile, type Task } from '../../ipc/ipc.model.ts';
import {
	canContinue,
	formatDuration,
	newTask,
	presetOf,
	putTask,
	runDuration,
	runTone,
	taskProblem,
	tidyTask,
} from './tasks.model.ts';

const provider = (change: Partial<ProviderProfile> = {}): ProviderProfile => ({
	id: 'claude',
	command: 'claude',
	commandsDir: '',
	detectArgs: [],
	disabled: false,
	askMode: '',
	liveActions: [],
	liveEffort: '',
	liveFast: '',
	liveModeKeys: '',
	liveModel: '',
	effortArgs: [],
	efforts: [],
	env: {},
	folderArgs: [],
	headlessArgs: ['-p', '{prompt}'],
	headlessParser: 'claude-stream-json',
	installHint: '',
	instructionsArgs: [],
	interactiveArgs: [],
	label: 'Claude',
	modelArgs: [],
	models: [],
	permissionArgs: ['--permission-mode', '{mode}'],
	promptArgs: [],
	resumeArgs: [],
	statusHooks: '',
	toolsArgs: [],
	...change,
});

const task = (change: Partial<Task> = {}): Task => ({
	...newTask('t1'),
	harness: 'C:/harnesses/Incidents',
	name: 'Morning incidents',
	prompt: '/harness-start list',
	...change,
});

describe('canContinue', () => {
	test('the step of a flow is not gone on with as a task', () => {
		expect(canContinue('ok', 'flow')).toBe(false);
		expect(canContinue('ok', 'manual')).toBe(true);
	});

	test('only a run that started and ended left a session', () => {
		expect(
			(
				[
					'ok',
					'failed',
					'stopped',
					'timeout',
					'running',
					'missed',
					'skipped',
				] as const
			).filter((status) => canContinue(status)),
		).toEqual(['ok', 'failed', 'stopped', 'timeout']);
	});
});

describe('tasks', () => {
	test('a new task is off: nothing spends tokens before the person says so', () => {
		const fresh = newTask('t1');

		expect(fresh.enabled).toBe(false);
		expect(fresh.notify).toBe(true);
		expect(fresh.permissionMode).toBe('');
		expect(presetOf(fresh.cron)).toBe('daily');
	});

	test('a schedule is one of the offered ones, or a custom one', () => {
		expect(presetOf('0 * * * *')).toBe('hourly');
		expect(presetOf(' 0 9 * * 1-5 ')).toBe('weekdays');
		expect(presetOf('*/5 * * * *')).toBe('custom');
		expect(presetOf('')).toBe('custom');
	});

	test('what keeps a task from being kept is said, one thing at a time', () => {
		expect(taskProblem(task())).toBeNull();
		expect(taskProblem(task({ name: '  ' }))).toBe('name');
		expect(taskProblem(task({ harness: '' }))).toBe('harness');
		expect(taskProblem(task({ prompt: ' ' }))).toBe('prompt');
		expect(taskProblem(task({ cron: '0 9 * *' }))).toBe('cron');
		expect(taskProblem(task({ cron: '0 9 * * * *' }))).toBe('cron');
		expect(taskProblem(task({ timeoutMinutes: 0 }))).toBe('timeout');
		expect(taskProblem(task({ timeoutMinutes: 1.5 }))).toBe('timeout');
		expect(taskProblem(task({ timeoutMinutes: 24 * 60 + 1 }))).toBe(
			'timeout',
		);
	});

	test('a task is kept tidy, with no mode for a tool that has none', () => {
		const written = task({
			cron: '  0   9 * *  1 ',
			name: ' Morning ',
			permissionMode: 'acceptEdits',
			prompt: ' /list \n',
		});

		expect(tidyTask(written, provider())).toMatchObject({
			cron: '0 9 * * 1',
			name: 'Morning',
			permissionMode: 'acceptEdits',
			prompt: '/list',
		});
		expect(
			tidyTask(written, provider({ permissionArgs: [] })).permissionMode,
		).toBe('');
		expect(tidyTask(written, undefined).permissionMode).toBe('');
	});

	test('a task is kept over the one with its id, or added at the end', () => {
		const first = task();
		const second = task({ id: 't2', name: 'Second' });
		const both = putTask([first], second);

		expect(both.map(({ id }) => id)).toEqual(['t1', 't2']);
		expect(
			putTask(both, { ...first, name: 'Renamed' }).map(
				({ name }) => name,
			),
		).toEqual(['Renamed', 'Second']);
	});
});
