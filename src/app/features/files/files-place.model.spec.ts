import { describe, expect, test } from 'vitest';
import { type Pane, type Tab } from '../workspace/tabs.model.ts';
import {
	holds,
	leftOut,
	ownerFor,
	pathSteps,
	placeOf,
} from './files-place.model.ts';

const parent = (path: string) => path.slice(0, path.lastIndexOf('/'));
const pane = (change: Partial<Pane>): Pane => ({
	id: 'one',
	kind: 'terminal',
	launch: { args: [], command: 'pwsh', cwd: 'C:/work' },
	title: 'pwsh',
	...change,
});
const file = (path: string, change: Partial<Pane> = {}) =>
	pane({
		id: 'file',
		cwd: parent(path),
		document: { isPreview: false, path },
		kind: 'document',
		launch: { args: [], command: '' },
		...change,
	});
const tab = (id: string, panes: Pane[], change: Partial<Tab> = {}): Tab => ({
	activePaneId: panes[0].id,
	id,
	panes,
	...change,
});
const none = () => undefined;

describe('placeOf', () => {
	test('is where a terminal is now, and not where it started', () => {
		const one = pane({ cwd: String.raw`C:\work\src` });

		expect(placeOf([tab('a', [one])], one, none)).toBe(
			String.raw`C:\work\src`,
		);
		expect(placeOf([], pane({}), none)).toBe('C:/work');
	});

	test('is the folder of the terminal a file was opened from', () => {
		const one = file('C:/work/src/a.ts');
		const tabs = [tab('a', [pane({})]), tab('b', [one], { parentId: 'a' })];

		expect(placeOf(tabs, one, none)).toBe('C:/work');
	});

	test('is its own folder when that terminal is somewhere else', () => {
		const one = file('D:/other/a.ts');
		const tabs = [tab('a', [pane({})]), tab('b', [one], { parentId: 'a' })];

		expect(placeOf(tabs, one, none)).toBe('D:/other');
	});

	test('is the one of the terminal beside a file, in the same tab', () => {
		const one = file('C:/work/src/a.ts');

		expect(placeOf([tab('a', [one, pane({})])], one, none)).toBe('C:/work');
	});

	test('is the one a draft was written from', () => {
		const one = file('untitled:/request-1.http', { cwd: undefined });
		const tabs = [tab('a', [pane({})]), tab('b', [one], { parentId: 'a' })];

		expect(placeOf(tabs, one, none)).toBe('C:/work');
		expect(placeOf([], one, none)).toBeUndefined();
	});

	test('is the folder a flow works in, when it has one', () => {
		const flow = pane({
			flowId: 'f',
			kind: 'flow',
			launch: { args: [], command: '', cwd: '' },
		});

		expect(placeOf([], flow, () => 'C:/flow')).toBe('C:/flow');
		expect(placeOf([], flow, () => '')).toBeUndefined();
		expect(placeOf([], undefined, none)).toBeUndefined();
	});
});

describe('ownerFor', () => {
	const work = tab('work', [pane({ id: 'w' })]);
	const other = tab('other', [pane({ id: 'o', cwd: 'D:/other' })]);
	const deep = tab('deep', [pane({ id: 'd', cwd: 'C:/work/api' })]);
	const loose = tab('loose', [file('C:/notes/todo.md', { id: 'l' })]);
	const under = tab('under', [file('C:/work/a.ts', { id: 'u' })], {
		parentId: 'work',
	});

	test('is the tab on show for a file of its folder', () => {
		expect(ownerFor([work, other], 'work', 'C:/work/src/a.ts')).toBe(
			'work',
		);
	});

	test('is the tab a file on show is under', () => {
		expect(ownerFor([work, under], 'under', 'C:/work/b.ts')).toBe('work');
	});

	test('is the tab whose folder holds it, the nearest, not the one on show', () => {
		const tabs = [work, deep, other, loose];

		expect(ownerFor(tabs, 'other', 'C:/work/api/routes.ts')).toBe('deep');
		expect(ownerFor(tabs, 'other', 'C:/work/readme.md')).toBe('work');
		// from a file on its own, and from what is in a bar
		expect(ownerFor(tabs, 'loose', 'C:/work/readme.md')).toBe('work');
		expect(
			ownerFor(
				[work, { ...other, dock: 'right' }],
				'other',
				'C:/work/a.ts',
			),
		).toBe('work');
	});

	test('is the tab on show for a file pressed in the tree that follows it', () => {
		// the tree of its repository: the file is over the folder of the terminal
		expect(
			ownerFor([work, deep], 'deep', 'C:/work/readme.md', 'C:/work'),
		).toBe('deep');
		// a tree pinned elsewhere is of the tab of that folder
		expect(
			ownerFor([work, other], 'work', 'D:/other/x.ts', 'D:/other'),
		).toBe('other');
	});

	test('is the tab on show for a file of no folder on show, and none without one', () => {
		expect(ownerFor([work, other], 'work', 'E:/far/x.ts')).toBe('work');
		expect(ownerFor([work, loose], 'loose', 'E:/far/x.ts')).toBeUndefined();
		expect(ownerFor([loose], 'loose', 'C:/notes/b.md')).toBeUndefined();
		expect(
			ownerFor([{ ...work, dock: 'left' }], 'work', 'C:/work/a.ts'),
		).toBeUndefined();
	});
});

describe('holds', () => {
	test('tells a folder from another whose name starts the same', () => {
		expect(holds('C:/work', String.raw`c:\Work\a.ts`)).toBe(true);
		expect(holds('C:/work', 'C:/workshop/a.ts')).toBe(false);
		expect(holds('C:/', 'C:/a.ts')).toBe(true);
	});
});

describe('pathSteps', () => {
	test('goes from the drive down to the folder', () => {
		expect(pathSteps(String.raw`C:\work\api`)).toEqual([
			{ label: 'C:', path: 'C:/' },
			{ label: 'work', path: 'C:/work' },
			{ label: 'api', path: 'C:/work/api' },
		]);
	});

	test('goes from the root, and from a home folder', () => {
		expect(pathSteps('/srv/api').map(({ label }) => label)).toEqual([
			'/',
			'srv',
			'api',
		]);
		expect(pathSteps('~/api').map(({ path }) => path)).toEqual([
			'~',
			'~/api',
		]);
	});
});

describe('leftOut', () => {
	test('leaves nothing out of what fits', () => {
		expect(leftOut([20, 30, 40], 100, 10)).toEqual([0, 0]);
	});

	test('leaves out the middle, from its start, and never the ends', () => {
		expect(leftOut([20, 30, 40, 50], 120, 10)).toEqual([1, 2]);
		expect(leftOut([20, 30, 40, 50], 10, 10)).toEqual([1, 3]);
		expect(leftOut([200, 300], 10, 10)).toEqual([0, 0]);
	});
});
