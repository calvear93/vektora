import { describe, expect, test } from 'vitest';
import { type Tab } from '../../workspace/tabs.model.ts';
import {
	changedFile,
	type Driven,
	lastLines,
	listOpen,
	logged,
	named,
	whatOf,
} from './drive.model.ts';

const pane = (id: string, more = {}) => ({
	id,
	kind: 'terminal' as const,
	launch: { args: [], command: 'pwsh', cwd: 'D:/api' },
	title: 'PowerShell',
	...more,
});

describe('named', () => {
	const all = [
		{ id: 'aaaa1111-x' },
		{ id: 'aaaa2222-x' },
		{ id: 'diff' },
		{ id: 'a' },
	];

	test('finds one by the start of its id', () => {
		expect(named(all, 'aaaa1111')?.id).toBe('aaaa1111-x');
		expect(named(all, 'diff')?.id).toBe('diff');
	});

	test('finds nothing when it may be another one', () => {
		expect(named(all, 'aaaa')).toBeUndefined();
		expect(named(all, 'aa')).toBeUndefined();
		expect(named(all, '')).toBeUndefined();
		expect(named(all, 'bbbbbbbb')).toBeUndefined();
	});
});

describe('listOpen', () => {
	test('tells names and folders, and which one is of Claude', () => {
		const tabs: Tab[] = [
			{
				activePaneId: 'aaaa1111-x',
				id: 'aaaa1111-x',
				panes: [
					pane('aaaa1111-x'),
					pane('bbbb1111-x', { cwd: 'D:/web' }),
				],
			},
		];
		const [tab] = JSON.parse(
			listOpen(tabs, {
				ownId: 'aaaa1111-x',
				shown: ['aaaa1111-x'],
				told: new Set(['aaaa1111-x']),
			}),
		) as [{ isShown: boolean; panes: object[] }];

		expect(tab.isShown).toBe(true);
		expect(tab.panes).toEqual([
			{
				id: 'aaaa1111',
				folder: 'D:/api',
				isYou: true,
				kind: 'agent',
				name: 'PowerShell',
			},
			{
				id: 'bbbb1111',
				folder: 'D:/web',
				kind: 'terminal',
				name: 'PowerShell',
			},
		]);
	});
});

describe('changedFile', () => {
	const files = [{ path: 'src/a.ts' }, { path: 'web/src/a.ts' }];
	const find = (path: string, folder = 'D:\\repo\\web') =>
		changedFile(files, { folder, path, root: 'D:/repo' })?.path;

	test('finds it from the folder Claude works in, or whole', () => {
		expect(find('src/a.ts')).toBe('web/src/a.ts');
		expect(find('./src\\a.ts', 'D:/repo')).toBe('src/a.ts');
		expect(find('D:\\repo\\src\\a.ts')).toBe('src/a.ts');
	});

	test('finds only what git lists', () => {
		expect(find('src/b.ts')).toBeUndefined();
		expect(find('../../secret')).toBeUndefined();
	});
});

test('keeps the last lines, without the empty ones at the end', () => {
	expect(lastLines('a\nb\nc\n\n', 2)).toBe('b\nc');
	expect(lastLines('a', 5)).toBe('a');
});

test('says what an action is about in one line', () => {
	expect(
		whatOf({ input: { line: 4, path: 'a.ts' }, name: 'open_file' }),
	).toBe('a.ts 4');
	expect(
		whatOf({
			input: { method: 'GET', url: 'https://a' },
			name: 'send_request',
		}),
	).toBe('GET https://a');
	expect(
		whatOf({
			input: { command: 'x'.repeat(400) },
			name: 'run_in_terminal',
		}),
	).toHaveLength(200);
	expect(whatOf({ input: {}, name: 'list_open' })).toBe('');
});

test('forgets the oldest actions', () => {
	const entry = (id: string): Driven => ({
		id,
		at: 0,
		name: 'list_open',
		state: 'done',
		what: '',
	});
	let log: Driven[] = [];

	for (let count = 0; count < 130; count++)
		log = logged(log, entry(String(count)));

	expect(log).toHaveLength(100);
	expect(log[0]?.id).toBe('129');
});
