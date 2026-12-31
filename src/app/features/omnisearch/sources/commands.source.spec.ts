import { describe, expect, test, vi } from 'vitest';
import { APP_TEXTS_EN } from '../../../i18n/en.ts';
import { type ShellProfile } from '../../../ipc/ipc.model.ts';
import {
	type CommandHandlers,
	commandItems,
	type CommandSources,
} from './commands.source.ts';

const shell = (id: string): ShellProfile => ({
	id,
	args: [],
	color: '',
	command: `${id}.exe`,
	cwd: '',
	disabled: false,
	env: {},
	icon: '',
	label: id.toUpperCase(),
});

const handlers = () =>
	new Proxy({} as CommandHandlers, {
		get: (target, name: keyof CommandHandlers) =>
			(target[name] ??= vi.fn() as never),
	});

const sources = (change: Partial<CommandSources> = {}): CommandSources => ({
	canSplit: true,
	closedTabs: 0,
	density: 'normal',
	keys: { split: 'Ctrl+Shift+D' },
	layout: 'top',
	panels: { bottom: [], left: ['files'], right: ['agents', 'git'] },
	panes: 1,
	shells: [shell('pwsh'), shell('cmd')],
	tabs: 2,
	tasks: [{ id: 'morning', isRunning: true, name: 'Morning incidents' }],
	texts: APP_TEXTS_EN,
	...change,
});

test('the shortcut of a new tab is beside the shell it opens, wherever it is', () => {
	const described = commandItems(
		sources({
			defaultShellId: 'cmd',
			keys: { newTab: 'Ctrl+Shift+T' },
		}),
		handlers(),
	).filter(({ keys }) => keys === 'Ctrl+Shift+T');

	expect(described.map(({ id }) => id)).toStrictEqual(['terminal:cmd']);
});

describe('commands of the search', () => {
	test('what is asked of the remote is there in a repository, and off when it cannot be done', () => {
		const of = (git?: object) =>
			commandItems(sources(), { ...handlers(), git } as CommandHandlers)
				.filter(({ id }) => id.startsWith('git-'))
				.map(({ disabled, id }) => [id, Boolean(disabled)]);

		expect(of()).toStrictEqual([]);
		expect(of({ fetch: vi.fn(), fetchAll: vi.fn() })).toStrictEqual([
			['git-sync', true],
			['git-fetch', false],
			['git-fetch-all', false],
			['git-pull', true],
			['git-push', true],
		]);
	});

	test('moves the pane only when it has somewhere to go', () => {
		const does = handlers();
		const alone = commandItems(sources(), does);
		const split = commandItems(sources({ panes: 2 }), does);

		expect(alone.some(({ id }) => id === 'move-pane-left')).toBe(false);

		split.find(({ id }) => id === 'move-pane-top')?.run();
		split.find(({ id }) => id === 'pop-pane')?.run();

		expect(does.movePane).toHaveBeenCalledWith('top');
		expect(does.popPane).toHaveBeenCalledTimes(1);
	});

	test('opens a terminal of each profile', () => {
		const does = handlers();
		const commands = commandItems(sources(), does);

		commands.find(({ id }) => id === 'terminal:cmd')?.run();

		expect(does.newTab).toHaveBeenCalledWith(
			expect.objectContaining({ id: 'cmd' }),
		);
	});

	test('tells the shortcut of a command, and what cannot be done now', () => {
		const commands = commandItems(
			sources({ canSplit: false, tabs: 0 }),
			handlers(),
		);
		const command = (id: string) =>
			commands.find((other) => other.id === id);

		expect(command('split')).toMatchObject({
			disabled: true,
			keys: 'Ctrl+Shift+D',
		});
		expect(command('close-pane')?.disabled).toBe(true);
		expect(command('next-tab')?.disabled).toBe(true);
	});

	test('offers the densities, the one in use marked, and the themes', () => {
		const does = handlers();
		const commands = commandItems(sources({ density: 'touch' }), does);
		const densities = commands.filter(({ id }) =>
			id.startsWith('density-'),
		);

		expect(densities).toHaveLength(3);
		expect(
			densities.filter(({ isCurrent }) => isCurrent).map(({ id }) => id),
		).toStrictEqual(['density-touch']);

		densities.find(({ id }) => id === 'density-compact')?.run();

		expect(does.setDensity).toHaveBeenCalledWith('compact');
		expect(commands.find(({ id }) => id === 'change-theme')?.opens).toBe(
			'theme',
		);
	});

	test('moves a view to a bar it is not in', () => {
		const does = handlers();
		const commands = commandItems(sources(), does);
		const move = commands.find(({ id }) => id === 'layout:git:left');

		expect(move?.label).toBe('Layout: move Git to the left bar');

		move?.run();

		expect(does.moveView).toHaveBeenCalledWith('git', 'left');
		expect(commands.some(({ id }) => id === 'layout:git:right')).toBe(
			false,
		);
	});

	test('moves the tabs to another place, not to the one they are in', () => {
		const does = handlers();
		const commands = commandItems(sources({ layout: 'side' }), does);
		const places = commands.filter(({ id }) => id.startsWith('tabs-'));

		expect(places.map(({ label }) => label)).toStrictEqual([
			'Show the tabs as icons',
			'Show the tabs at the top',
		]);

		places.at(-1)?.run();

		expect(does.setLayout).toHaveBeenCalledWith('top');
	});

	test('opens the draft of a request, the tasks and their history, and runs a task', () => {
		const does = handlers();
		const commands = commandItems(sources(), does);
		const pick = (id: string) =>
			commands.find((command) => command.id === id)?.run();

		pick('http:new');
		pick('notebook:python');
		pick('tasks');
		pick('tasks:history');
		pick('task:morning');

		expect(does.newRequest).toHaveBeenCalledOnce();
		expect(does.newNotebook).toHaveBeenCalledWith('python');
		expect(does.settings).toHaveBeenCalledWith('tasks');
		expect(does.taskHistory).toHaveBeenCalledOnce();
		expect(does.runTask).toHaveBeenCalledWith('morning');
		// one that is running says so
		expect(commands.find(({ id }) => id === 'task:morning')).toMatchObject({
			label: 'Run Morning incidents now',
			state: { isLive: true, label: 'Running' },
		});
	});
});
