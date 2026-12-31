import { describe, expect, test } from 'vitest';
import {
	asksBeforeClosing,
	closingTabs,
	confirmCloseOf,
	MANY_TABS,
	runningIn,
} from './close-guard.model.ts';
import { type Pane, type Tab } from './tabs.model.ts';

const pane = (id: string, given: Partial<Pane> = {}): Pane => ({
	id,
	kind: 'terminal',
	launch: { args: [], command: 'pwsh' },
	title: id,
	...given,
});

describe('runningIn', () => {
	test('finds the agents that have not ended and the terminals at work', () => {
		const panes = [
			pane('idle'),
			pane('build'),
			pane('agent', { kind: 'agent' }),
			pane('done', { exitCode: 0, kind: 'agent' }),
		];

		expect(runningIn(panes, new Set(['build', 'done']))).toStrictEqual([
			'build',
			'agent',
		]);
	});
});

describe('closingTabs', () => {
	const tab = (id: string, ...panes: Pane[]): Tab => ({
		activePaneId: panes[0].id,
		id,
		panes,
	});
	const tabs = [
		tab('plain', pane('a')),
		tab('busy', pane('b'), pane('build')),
		tab('notes', pane('c'), pane('notes.md'), pane('server')),
		tab('other', pane('d')),
	];

	test('of a window, all of them: what is lost first, each at its pane', () => {
		const rows = closingTabs(
			{
				kind: 'window',
				running: ['build', 'server'],
				tabs: 4,
				unsaved: ['notes.md'],
			},
			tabs,
		);

		expect(
			rows.map(({ paneId, tab: { id } }) => [id, paneId]),
		).toStrictEqual([
			['notes', 'notes.md'],
			['busy', 'build'],
			['plain', 'a'],
			['other', 'd'],
		]);
		expect(rows[0].running.map(({ id }) => id)).toStrictEqual(['server']);
	});

	test('of a pane, of a tab and of several, only what closes', () => {
		const idsOf = (question: object) =>
			closingTabs(
				{ kind: 'tab', running: ['build'], tabs: 4, ...question },
				tabs,
			).map((row) => row.tab.id);

		expect(idsOf({ id: 'build', kind: 'pane' })).toStrictEqual(['busy']);
		expect(idsOf({ id: 'busy' })).toStrictEqual(['busy']);
		expect(idsOf({ ids: ['plain', 'busy'], kind: 'tabs' })).toStrictEqual([
			'busy',
			'plain',
		]);
		// one that ended while it was asked
		expect(idsOf({ id: 'gone' })).toStrictEqual([]);
	});
});

describe('asksBeforeClosing', () => {
	test('a tab asks only for what it would end', () => {
		expect(
			asksBeforeClosing({ kind: 'tab', running: [], tabs: 30 }, 'always'),
		).toBe(false);
		expect(
			asksBeforeClosing(
				{ kind: 'tab', running: ['build'], tabs: 1 },
				'running',
			),
		).toBe(true);
	});

	test('a window with changes that are not saved asks, whatever the settings say', () => {
		const question = {
			kind: 'window' as const,
			running: [],
			tabs: 1,
			unsaved: ['notes.md'],
		};

		expect(asksBeforeClosing(question, 'never')).toBe(true);
		expect(asksBeforeClosing(question, 'running')).toBe(true);
		expect(asksBeforeClosing({ ...question, unsaved: [] }, 'never')).toBe(
			false,
		);
	});

	test('the window asks when it holds many tabs', () => {
		expect(
			asksBeforeClosing(
				{ kind: 'window', running: [], tabs: MANY_TABS },
				'running',
			),
		).toBe(false);
		expect(
			asksBeforeClosing(
				{ kind: 'window', running: [], tabs: MANY_TABS + 1 },
				'running',
			),
		).toBe(true);
	});

	test('the settings make it ask always, or never', () => {
		expect(
			asksBeforeClosing(
				{ kind: 'window', running: [], tabs: 1 },
				'always',
			),
		).toBe(true);
		expect(
			asksBeforeClosing(
				{ kind: 'window', running: [], tabs: 0 },
				'always',
			),
		).toBe(false);
		expect(
			asksBeforeClosing(
				{ kind: 'window', running: ['build'], tabs: 20 },
				'never',
			),
		).toBe(false);
	});
});

describe('confirmCloseOf', () => {
	test('takes what it knows, and asks while something runs otherwise', () => {
		expect(confirmCloseOf('never')).toBe('never');
		expect(confirmCloseOf('sometimes')).toBe('running');
		expect(confirmCloseOf(undefined)).toBe('running');
	});
});
