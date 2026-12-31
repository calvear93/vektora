import { describe, expect, test, vi } from 'vitest';
import {
	groupSections,
	nextScope,
	rank,
	readQuery,
	rememberItem,
	type SearchItem,
	startSections,
} from './omnisearch.model.ts';

const item = (label: string, more: Partial<SearchItem> = {}): SearchItem => ({
	id: label,
	action: 'Run',
	kind: 'command',
	label,
	run: vi.fn(),
	scope: 'commands',
	...more,
});

const found = (
	items: SearchItem[],
	query: string,
	recent: readonly string[] = [],
) => rank(items, query, recent).map((ranked) => ranked.item.label);

describe('what was typed', () => {
	test.each([
		['>split', { scope: 'commands', text: 'split' }],
		['  @ inc', { scope: 'agents', text: 'inc' }],
		['#main', { scope: 'git', text: 'main' }],
		['%todo', { scope: 'text', text: 'todo' }],
		[
			'/review',
			{ kind: 'harness-command', scope: 'agents', text: 'review' },
		],
		['?', { isHelp: true, text: '' }],
		[' a > b ', { text: 'a > b' }],
		['', { text: '' }],
	])('%j', (typed, expected) => {
		expect(readQuery(typed)).toStrictEqual(expected);
	});
});

describe('the order of the results', () => {
	test('whole, start, start of its words, initials, a part, and the rest', () => {
		const items = [
			item('Other', { keywords: ['tab'] }),
			item('Database'.replace('Data', 'Stab')),
			item('New tab'),
			item('Tabs at the side'),
			item('Tab'),
			item('Turn a bulb on'),
		];

		expect(found(items, 'tab')).toStrictEqual([
			'Tab',
			'Tabs at the side',
			'New tab',
			'Turn a bulb on',
			'Stabbase',
			'Other',
		]);
	});

	test('each word is looked for, in any order, accents and case aside', () => {
		const items = [item('Sesión de Ánimo'), item('Sesión')];

		expect(found(items, 'ANIMO sesion')).toStrictEqual(['Sesión de Ánimo']);
		expect(found(items, 'nothing')).toStrictEqual([]);
	});

	test('the other name of a result counts as the one it shows', () => {
		const items = [
			item('Reviews of code'),
			item('Start Reviews', { name: 'Reviews', scope: 'agents' }),
		];

		expect(found(items, 'reviews')[0]).toBe('Start Reviews');
	});

	test('between two alike, what is open and what was chosen go first', () => {
		const items = [
			item('api one'),
			item('api two'),
			item('api open', { scope: 'open' }),
		];

		expect(found(items, 'api', ['api two'])).toStrictEqual([
			'api open',
			'api two',
			'api one',
		]);
	});

	test('an agent goes before another of its harness, even the one on show', () => {
		const start = item('Start another Reviews', {
			name: 'Reviews',
			scope: 'agents',
		});
		const agent = item('Reviews', {
			isCurrent: true,
			kind: 'agent',
			scope: 'open',
		});

		expect(found([start, agent], 'reviews', [start.id])[0]).toBe('Reviews');
	});

	test('a commit goes behind what has it for a name', () => {
		const items = [
			item('api: a commit', { kind: 'commit', scope: 'git' }),
			item('my-api.ts', { kind: 'file', scope: 'files' }),
		];

		expect(found(items, 'api')[0]).toBe('my-api.ts');
	});

	test('what cannot be done goes behind, and what is typed for nothing keeps its order', () => {
		const items = [item('split it', { disabled: true }), item('a split')];

		expect(found(items, 'split')).toStrictEqual(['a split', 'split it']);
		expect(found(items, ' ')).toStrictEqual(['split it', 'a split']);
	});
});

describe('the headings', () => {
	test('each has a few, says how many more, and goes where its best is', () => {
		const ranked = rank(
			[
				item('xx tab'),
				...['a', 'b', 'c'].map((name) =>
					item(`tab ${name}`, { scope: 'files' }),
				),
			],
			'tab',
		);

		expect(
			groupSections(ranked, 2).map(({ id, hidden, items }) => [
				id,
				items.length,
				hidden,
			]),
		).toStrictEqual([
			['files', 2, 1],
			['commands', 1, 0],
		]);
	});

	test('before anything is typed: who waits, what is open, the last and a few', () => {
		const open = (label: string, more: Partial<SearchItem> = {}) =>
			item(label, { kind: 'agent', scope: 'open', ...more });
		const items = [
			open('here', { isCurrent: true }),
			open('calm'),
			open('waits', { state: { label: 'Needs you', tone: 'warning' } }),
			item('split'),
			item('off', { disabled: true }),
			item('settings'),
		];

		expect(
			startSections(
				items,
				['settings', 'gone', 'off'],
				['split', 'settings'],
			).map((section) => [
				section.id,
				section.items.map(({ label }) => label),
			]),
		).toStrictEqual([
			['open', ['waits', 'calm']],
			['recent', ['settings']],
			['suggested', ['split']],
		]);
	});
});

test('only what is there the next time is kept, once and up to a number', () => {
	expect(rememberItem(['a', 'b'], item('b'))).toStrictEqual(['b', 'a']);
	expect(
		rememberItem(['a'], item('secret', { kind: 'terminal-text' })),
	).toStrictEqual(['a']);
	expect(
		rememberItem(
			Array.from({ length: 20 }, (_, index) => `${index}`),
			item('new'),
		),
	).toHaveLength(20);
});

test('the scopes go around', () => {
	expect(nextScope('all', 1)).toBe('open');
	expect(nextScope('all', -1)).toBe('git');
	expect(nextScope('git', 1)).toBe('all');
});
