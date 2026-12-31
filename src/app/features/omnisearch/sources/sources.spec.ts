import { describe, expect, test, vi } from 'vitest';
import { APP_TEXTS_EN } from '../../../i18n/en.ts';
import { type Harness } from '../../../ipc/ipc.model.ts';
import { type Pane, type Workspace } from '../../workspace/tabs.model.ts';
import { agentItems } from './agents.source.ts';
import { fileItems, fileLook, fileTextItems } from './files.source.ts';
import { gitItems } from './git.source.ts';
import { openItems } from './open.source.ts';

const texts = APP_TEXTS_EN;
const HARNESS: Harness = {
	id: '~/harnesses/reviews',
	avatar: '',
	mark: '',
	color: '',
	description: 'Reviews pull requests.',
	icon: '',
	isRoot: false,
	name: 'Reviews',
	panel: null,
	path: '~/harnesses/reviews',
	root: '',
	shortcuts: [],
	commands: [
		{
			argumentHint: '<pr>',
			description: 'Review one pull request',
			featured: true,
			name: 'review',
			provider: 'claude',
		},
		{
			argumentHint: '',
			description: '',
			featured: false,
			name: 'only-other',
			provider: 'other',
		},
	],
};

const pane = (id: string, more: Partial<Pane> = {}) =>
	({
		id,
		kind: 'terminal',
		launch: { args: [], command: 'pwsh', cwd: 'C:/work', env: {} },
		title: id,
		...more,
	}) as unknown as Pane;

const agent = (id: string) =>
	pane(id, {
		agent: { harnessId: HARNESS.id, id: `agent-${id}`, reportsState: true },
		kind: 'agent',
	} as Partial<Pane>);

const workspace = (...tabs: Pane[][]) =>
	({
		activeTabId: 'tab-0',
		tabs: tabs.map((panes, index) => ({
			activePaneId: panes[0].id,
			id: `tab-${index}`,
			panes,
		})),
	}) as unknown as Workspace;

describe('what is open', () => {
	const items = (
		space: Workspace,
		more: Partial<Parameters<typeof openItems>[0]> = {},
		does = { goToPane: vi.fn(), startAgent: vi.fn() },
	) =>
		openItems(
			{
				activity: {},
				attention: {},
				canStart: true,
				harnesses: [HARNESS],
				texts,
				workspace: space,
				...more,
			},
			does,
		);

	test('each pane is one, even two of a tab, and choosing it goes there', () => {
		const does = { goToPane: vi.fn(), startAgent: vi.fn() };
		const found = items(
			workspace([pane('one'), pane('two')], [pane('three')]),
			{},
			does,
		);

		expect(found.map(({ id }) => id)).toStrictEqual([
			'open:one',
			'open:two',
			'open:three',
		]);
		expect(found[0]).toMatchObject({
			isCurrent: true,
			state: { label: 'Current' },
		});

		found[1].run();

		expect(does.goToPane).toHaveBeenCalledWith('two');
	});

	test('an agent says what it is at, and offers another of its harness', () => {
		const does = { goToPane: vi.fn(), startAgent: vi.fn() };
		const [found] = items(
			workspace([agent('a')]),
			{ activity: { 'agent-a': 'waiting' } },
			does,
		);

		expect(found).toMatchObject({
			alsoIn: 'agents',
			kind: 'agent',
			name: 'Reviews',
			state: { tone: 'warning' },
		});

		found.alternative?.run();

		expect(does.startAgent).toHaveBeenCalledWith(HARNESS);
		expect(does.goToPane).not.toHaveBeenCalled();
		// with no tool to run it there is nothing to start
		expect(
			items(workspace([agent('a')]), { canStart: false })[0].alternative,
		).toBeUndefined();
	});

	test('a terminal that ended says how, and a file that it is not saved', () => {
		const [bad, good, file] = items(
			workspace(
				[pane('bad', { exitCode: 1 })],
				[pane('good', { exitCode: 0 })],
				[
					pane('file', {
						document: { path: 'C:/work/a.ts' },
						isDirty: true,
						kind: 'document',
					} as Partial<Pane>),
				],
			),
		);

		expect(bad.state).toStrictEqual({ label: 'Failed', tone: 'danger' });
		expect(good.state).toStrictEqual({ label: 'Ended', tone: 'neutral' });
		expect(file.state?.label).toBe('Not saved');
	});
});

describe('agents to start', () => {
	const items = (
		more: Partial<Parameters<typeof agentItems>[0]> = {},
		does = {
			openAs: vi.fn(),
			openFlow: vi.fn(),
			startAgent: vi.fn(),
		},
	) =>
		agentItems(
			{
				opening: 'claude',
				providerId: 'claude',
				flows: [],
				harnesses: [HARNESS],
				open: new Set(),
				pinned: [],
				running: new Set(),
				texts,
				...more,
			},
			does,
		);

	test('a harness and the commands of the tool in use', () => {
		const does = {
			openAs: vi.fn(),
			openFlow: vi.fn(),
			startAgent: vi.fn(),
		};
		const found = items({}, does);

		expect(found.map(({ label }) => label)).toStrictEqual([
			'Start Reviews',
			'/review',
		]);

		found[1].run();

		expect(does.startAgent).toHaveBeenCalledWith(
			HARNESS,
			HARNESS.commands[0],
		);
	});

	test('one with an agent open starts another', () => {
		expect(items({ open: new Set([HARNESS.id]) })[0].label).toBe(
			'Start another Reviews',
		);
	});

	test('when they open a terminal, one does that alone and offers the agent', () => {
		const does = {
			openAs: vi.fn(),
			openFlow: vi.fn(),
			startAgent: vi.fn(),
		};
		const [found] = items({ opening: 'terminal' }, does);

		found.alternative?.run();

		expect(does.openAs).toHaveBeenCalledWith(HARNESS, 'claude');
		expect(does.startAgent).not.toHaveBeenCalled();
	});

	test('there is none without an AI tool', () => {
		expect(items({ providerId: undefined })).toStrictEqual([]);
	});
});

describe('files', () => {
	test('say where they are, and whether they changed or are open', () => {
		const open = vi.fn();
		const found = fileItems(
			['src/a.ts', 'b.md', 'c.json'],
			{
				marks: new Map([['c:/api/src/a.ts', 'modified']]),
				open: new Set(['c:/api/b.md']),
				root: 'C:/api',
				texts,
			},
			{ open },
		);

		expect(
			found.map(({ detail, label, state }) => [
				label,
				detail,
				state?.label,
			]),
		).toStrictEqual([
			['a.ts', 'src', 'Modified'],
			['b.md', undefined, 'Open'],
			['c.json', undefined, undefined],
		]);
		// there is no room beside: there is nothing else to do
		expect(found[0].alternative).toBeUndefined();

		found[0].run();

		expect(open).toHaveBeenCalledWith('C:/api/src/a.ts');
	});

	test('a line of a file opens it there', () => {
		const open = vi.fn();
		const [line] = fileTextItems(
			[{ line: 7, path: 'src/a.ts', text: 'const a = 1;' }],
			'C:/api',
			texts,
			{ open },
		);

		expect(line).toMatchObject({
			detail: 'src/a.ts:7',
			label: 'const a = 1;',
			scope: 'text',
		});

		line.run();

		expect(open).toHaveBeenCalledWith('C:/api/src/a.ts', 7);
	});

	test('each kind has its icon', () => {
		expect(
			['a.ts', 'a.md', 'a.json', 'a.png', 'a.sql', 'LICENSE'].map(
				(path) => fileLook(path).icon,
			),
		).toStrictEqual([
			'code',
			'document',
			'settings',
			'eye',
			'database',
			'file',
		]);
	});
});

test('a branch is gone to, unless it is the current one; a commit is seen', () => {
	const does = { showCommit: vi.fn(), switchTo: vi.fn() };
	const branch = (name: string, current: boolean) => ({
		ahead: 0,
		behind: 0,
		current,
		date: '2026-01-02T10:00:00Z',
		gone: false,
		name,
		remote: false,
		subject: 'feat: first',
		upstream: null,
	});
	const [main, other, commit] = gitItems(
		[branch('main', true), branch('feature', false)],
		[
			{
				author: 'Ana',
				date: '2026-01-02T10:00:00Z',
				hash: 'a1b2c3d',
				subject: 'feat: first',
			},
		],
		texts,
		'en',
		does,
	);

	expect(main.disabled).toBe(true);

	other.run();
	commit.run();

	expect(does.switchTo).toHaveBeenCalledWith('feature');
	expect(does.showCommit).toHaveBeenCalledWith('a1b2c3d');
	expect(commit.name).toBe('a1b2c3d');
});
