import { describe, expect, test } from 'vitest';
import { type Harness, type ProviderStatus } from '../../ipc/ipc.model.ts';
import { type Pane } from '../workspace/tabs.model.ts';
import {
	agentStatus,
	commandPrompt,
	commandsFor,
	mentionOf,
	nextWaiting,
	orderHarnesses,
	searchHarnesses,
	withHarnessLook,
} from './agents.model.ts';

const pane = (change: Partial<Pane> = {}): Pane => ({
	id: 'pane',
	kind: 'agent',
	launch: { args: [], command: 'claude' },
	title: 'Agent',
	agent: {
		harnessId: 'harness',
		id: 'agent',
		providerId: 'claude',
		reportsState: true,
	},
	...change,
});

const provider = (id: string, installed: boolean): ProviderStatus => ({
	id,
	installed,
	installHint: '',
	label: id,
	path: '',
	version: '',
});

const harness = (name: string, description = ''): Harness => ({
	id: name,
	avatar: '',
	mark: '',
	color: '',
	description,
	icon: '',
	isRoot: false,
	name,
	panel: null,
	path: name,
	root: '',
	shortcuts: [],
	commands: [
		{
			argumentHint: '<mode>',
			description: '',
			featured: true,
			name: 'start',
			provider: 'claude',
		},
		{
			argumentHint: '',
			description: '',
			featured: false,
			name: 'report',
			provider: 'other',
		},
	],
});

test('the next one that waits is the one after, and then around', () => {
	const ids = ['a', 'b', 'c', 'd'];
	const waits = (id: string) => id === 'a' || id === 'c';

	expect(nextWaiting(ids, 'b', waits)).toBe('c');
	expect(nextWaiting(ids, 'c', waits)).toBe('a');
	expect(nextWaiting(ids, undefined, waits)).toBe('a');
	// the one the person is in is not another one
	expect(nextWaiting(ids, 'c', (id) => id === 'c')).toBeUndefined();
});

test('a file is named from the folder of the agent, with its lines', () => {
	expect(mentionOf('D:\\api\\src\\a.ts', 'd:/api/')).toBe('@src/a.ts ');
	expect(mentionOf('D:/api/a.ts', 'D:/api', { from: 3, to: 9 })).toBe(
		'@a.ts#L3-9 ',
	);
	expect(mentionOf('D:/api/a.ts', 'D:/api', { from: 3, to: 3 })).toBe(
		'@a.ts#L3 ',
	);
	// another folder with the same start is not that one
	expect(mentionOf('D:/api-old/my file.ts', 'D:/api')).toBe(
		'@"D:/api-old/my file.ts" ',
	);
	expect(mentionOf('/a.ts', undefined)).toBe('@/a.ts ');
});

describe('agents', () => {
	test('an agent is what it last said, from starting to ended', () => {
		expect(agentStatus(pane(), {})).toBe('starting');
		expect(agentStatus(pane(), { agent: 'waiting' })).toBe('waiting');
		expect(agentStatus(pane({ exitCode: 0 }), { agent: 'working' })).toBe(
			'ended',
		);
		expect(agentStatus(pane({ exitCode: null }), {})).toBe('ended');
	});

	test('an agent whose process ended badly failed', () => {
		expect(agentStatus(pane({ exitCode: 1 }), { agent: 'working' })).toBe(
			'error',
		);
	});

	test('a tool that does not say what it does is just running', () => {
		const silent = pane({
			agent: {
				harnessId: 'harness',
				id: 'agent',
				providerId: 'other',
				reportsState: false,
			},
		});

		expect(agentStatus(silent, {})).toBe('running');
	});

	test('a harness offers the commands of the provider in use', () => {
		expect(
			commandsFor(harness('a'), 'claude').map(({ name }) => name),
		).toStrictEqual(['start']);
		expect(commandsFor(harness('a'), undefined)).toStrictEqual([]);
	});

	test('a command becomes the prompt a session starts from', () => {
		const [start] = harness('a').commands;

		expect(commandPrompt(start!)).toBe('/start');
		expect(commandPrompt(start!, '  list 42 ')).toBe('/start list 42');
	});

	test('harnesses are searched by name and by what they do', () => {
		const harnesses = [
			harness('Incidents', 'Follows incidents'),
			harness('Reviews', 'Reviews pull requests'),
		];
		const names = (search: string) =>
			searchHarnesses(harnesses, search).map(({ name }) => name);

		expect(names('')).toStrictEqual(['Incidents', 'Reviews']);
		expect(names('PULL rev')).toStrictEqual(['Reviews']);
		expect(names('nothing')).toStrictEqual([]);
	});

	test('the pinned go first in their order, then the ones used last', () => {
		const found = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }));
		const ids = (pinned: string[], recent: string[]) =>
			orderHarnesses(found, pinned, recent).map(({ id }) => id);

		expect(ids([], [])).toStrictEqual(['a', 'b', 'c', 'd', 'e']);
		expect(ids([], ['c', 'gone', 'b'])).toStrictEqual([
			'c',
			'b',
			'a',
			'd',
			'e',
		]);
		expect(ids(['e', 'gone', 'b'], ['c', 'b'])).toStrictEqual([
			'e',
			'b',
			'c',
			'a',
			'd',
		]);
	});

	test('what the person changes of a harness is kept apart, by its path', () => {
		const id = 'D:/harnesses/AI.Harness.Ops';

		expect(
			withHarnessLook({}, id, { color: 'blue', name: 'Ops' }),
		).toStrictEqual({ [id]: { color: 'blue', name: 'Ops' } });
		// what is not of its look stays
		expect(
			withHarnessLook({ [id]: { entry: ['start'], name: 'Ops' } }, id, {
				name: '',
			}),
		).toStrictEqual({ [id]: { entry: ['start'] } });
		// back to what the harness says: nothing is left of it
		expect(
			withHarnessLook({}, id, { shortcuts: [] }),
			'none at all is a choice, and not the ones of the harness',
		).toStrictEqual({ [id]: { shortcuts: [] } });
		expect(
			withHarnessLook({ [id]: { shortcuts: [] } }, id, {
				shortcuts: undefined,
			}),
		).toStrictEqual({});
		expect(
			withHarnessLook({ [id]: { name: 'Ops' }, other: {} }, id, {
				name: '',
			}),
		).toStrictEqual({ other: {} });
	});

	test('a harness named by its folder alone goes on from what it said', () => {
		const id = 'D:/harnesses/AI.Harness.Ops';
		const byFolder = { 'AI.Harness.Ops': { icon: 'star', name: 'Ops' } };

		expect(withHarnessLook(byFolder, id, { name: 'Mine' })).toStrictEqual({
			...byFolder,
			[id]: { icon: 'star', name: 'Mine' },
		});
		expect(
			withHarnessLook(byFolder, id, { icon: '', name: '' }),
		).toStrictEqual({ ...byFolder, [id]: {} });
	});
});
