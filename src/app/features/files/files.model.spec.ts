import { describe, expect, test } from 'vitest';
import { type FileEntry } from '../../ipc/ipc.model.ts';
import { type GitFile } from '../git/git.model.ts';
import {
	findFiles,
	flattenTree,
	gitMarks,
	isFileName,
	isWholePath,
	joinPath,
	nameOf,
	nativePath,
	parentOf,
	changesOf,
	relativeTo,
	treeMove,
} from './files.model.ts';

const entry = (path: string, kind: 'dir' | 'file' = 'file'): FileEntry => ({
	hidden: nameOf(path).startsWith('.'),
	kind,
	name: nameOf(path),
	path,
	size: 0,
});

const CHILDREN = {
	'C:/repo/src': [entry('C:/repo/src/api', 'dir'), entry('C:/repo/src/a.ts')],
	'C:/repo/src/api': [entry('C:/repo/src/api/routes.ts')],
	'C:/repo': [
		entry('C:/repo/.git', 'dir'),
		entry('C:/repo/src', 'dir'),
		entry('C:/repo/README.md'),
	],
};

const rows = (expanded: string[], showsHidden = false) =>
	flattenTree('C:/repo', CHILDREN, new Set(expanded), showsHidden);

const paths = (expanded: string[], showsHidden = false) =>
	rows(expanded, showsHidden).map(({ entry: { path } }) => path);

describe('paths', () => {
	test('the folder and the name of a path', () => {
		expect(parentOf('C:\\repo\\src\\a.ts')).toBe('C:/repo/src');
		expect(parentOf('C:/repo')).toBe('C:/');
		expect(parentOf('/home')).toBe('/');
		expect(nameOf('C:/repo/src/')).toBe('src');
		expect(joinPath('C:/', 'repo')).toBe('C:/repo');
	});

	test('a path as seen from its folder, whatever the case of the drive', () => {
		expect(relativeTo('c:/Repo', 'C:/repo/src/a.ts')).toBe('src/a.ts');
		expect(relativeTo('C:/repo', 'C:/repo')).toBe('');
		expect(relativeTo('C:/repo', 'C:/repository/a.ts')).toBe(
			'C:/repository/a.ts',
		);
	});

	test('a path as the system writes it', () => {
		expect(nativePath('C:/repo/a.ts')).toBe(String.raw`C:\repo\a.ts`);
		expect(nativePath('/home/me/a.ts')).toBe('/home/me/a.ts');
	});

	test('names a file can have', () => {
		expect(isFileName('notes.md')).toBe(true);
		expect(isFileName('  ')).toBe(false);
		expect(isFileName('..')).toBe(false);
		expect(isFileName('a/b')).toBe(false);
		expect(isFileName('a:b')).toBe(false);
		expect(isFileName('a\nb')).toBe(false);
	});
});

describe('the rows of the tree', () => {
	test('only open folders show what they hold, and hidden files stay out', () => {
		expect(paths([])).toStrictEqual(['C:/repo/src', 'C:/repo/README.md']);
		expect(paths(['C:/repo/src'])).toStrictEqual([
			'C:/repo/src',
			'C:/repo/src/api',
			'C:/repo/src/a.ts',
			'C:/repo/README.md',
		]);
		expect(rows(['C:/repo/src'])[1]).toMatchObject({
			depth: 1,
			isExpanded: false,
		});
		expect(paths([], true)[0]).toBe('C:/repo/.git');
	});

	test('a folder open inside a closed one is not shown', () => {
		expect(paths(['C:/repo/src/api'])).toHaveLength(2);
	});

	test('the arrows move as in any tree', () => {
		const open = rows(['C:/repo/src']);

		expect(treeMove(open, undefined, 'ArrowDown')).toStrictEqual({
			path: 'C:/repo/src',
			type: 'focus',
		});
		expect(treeMove(open, 'C:/repo/src', 'ArrowDown')).toMatchObject({
			path: 'C:/repo/src/api',
		});
		expect(treeMove(open, 'C:/repo/README.md', 'ArrowDown').type).toBe(
			'none',
		);
		expect(treeMove(open, 'C:/repo/src', 'End')).toMatchObject({
			path: 'C:/repo/README.md',
		});
	});

	test('right opens a folder and then goes in; left closes it and then goes out', () => {
		const open = rows(['C:/repo/src']);

		expect(treeMove(open, 'C:/repo/src/api', 'ArrowRight')).toStrictEqual({
			path: 'C:/repo/src/api',
			type: 'expand',
		});
		expect(treeMove(open, 'C:/repo/src', 'ArrowRight')).toStrictEqual({
			path: 'C:/repo/src/api',
			type: 'focus',
		});
		expect(treeMove(open, 'C:/repo/src', 'ArrowLeft')).toStrictEqual({
			path: 'C:/repo/src',
			type: 'collapse',
		});
		expect(treeMove(open, 'C:/repo/src/a.ts', 'ArrowLeft')).toStrictEqual({
			path: 'C:/repo/src',
			type: 'focus',
		});
		expect(treeMove(open, 'C:/repo/README.md', 'ArrowRight').type).toBe(
			'none',
		);
	});
});

/** A file as git tells it, with what changed of it. */
const file = (path: string, change: Partial<GitFile>): GitFile => ({
	conflict: false,
	conflictKind: null,
	originalPath: null,
	path,
	staged: null,
	unstaged: null,
	...change,
});

describe('what git says, on the tree', () => {
	test('each changed file has its mark, and so do the folders down to it', () => {
		const marks = gitMarks('C:/Repo', [
			file('src/api/routes.ts', { unstaged: 'modified' }),
			file('new.txt', { unstaged: 'untracked' }),
			file('src/added.ts', { staged: 'added' }),
			file('both.ts', { conflict: true, unstaged: 'modified' }),
		]);

		expect(marks.get('c:/repo/src/api/routes.ts')).toBe('modified');
		expect(marks.get('c:/repo/src/api')).toBe('modified');
		expect(marks.get('c:/repo/src')).toBe('modified');
		expect(marks.get('c:/repo/new.txt')).toBe('untracked');
		expect(marks.get('c:/repo/src/added.ts')).toBe('added');
		expect(marks.get('c:/repo/both.ts')).toBe('conflict');
		expect(marks.has('c:/repo')).toBe(false);
	});
});

describe('going to a file', () => {
	const FILES = [
		'docs/routes/index.md',
		'src/api/routes.ts',
		'src/routes.spec.ts',
		'src/app/subroutes.ts',
		'README.md',
	];

	test('the name counts more than the folders, and its start more than its middle', () => {
		expect(findFiles(FILES, 'routes', 10)).toStrictEqual([
			'src/api/routes.ts',
			'src/routes.spec.ts',
			'src/app/subroutes.ts',
			'docs/routes/index.md',
		]);
	});

	test('a part of the path finds it too, and nothing typed gives the first ones', () => {
		expect(findFiles(FILES, String.raw`api\rou`, 10)).toStrictEqual([
			'src/api/routes.ts',
		]);
		expect(findFiles(FILES, ' ', 2)).toHaveLength(2);
	});

	test('a path is whole from a drive, the root or the home folder', () => {
		for (const whole of [
			'C:\\repo\\a.http',
			'd:/repo/a.http',
			'/home/me/a.http',
			'~/projects/a.http',
			'  C:/a.http ',
		])
			expect(isWholePath(whole), whole).toBe(true);

		for (const part of [
			'a.http',
			'docs/a.http',
			'./a.http',
			'C:a.http',
			'',
		])
			expect(isWholePath(part), part).toBe(false);
	});
});

describe('changesOf', () => {
	const status = {
		files: [
			file('src/api/routes.ts', { unstaged: 'modified' }),
			file('src/new.ts', { staged: 'added' }),
			file('src/moved.ts', {
				originalPath: 'src/was.ts',
				staged: 'renamed',
			}),
		],
		root: 'C:/repo',
	};

	test('names the file from the root of its repository, not from where the tree starts', () => {
		expect(changesOf(status, 'C:\\repo\\src\\api\\routes.ts')).toEqual({
			dir: 'C:/repo',
			originalPath: null,
			path: 'src/api/routes.ts',
			source: 'unstaged',
		});
	});

	test('shows the staged side of what is only staged, with where it was', () => {
		expect(changesOf(status, 'C:/repo/src/new.ts').source).toBe('staged');
		expect(changesOf(status, 'C:/repo/src/moved.ts')).toMatchObject({
			originalPath: 'src/was.ts',
			source: 'staged',
		});
	});
});

describe('the files nested under another', () => {
	const children = {
		'/app': [
			entry('/app/src', 'dir'),
			entry('/app/a.spec.ts'),
			entry('/app/a.ts'),
			entry('/app/b.ts'),
			entry('/app/out.log'),
		],
	};
	const patterns = { '*.ts': '${capture}.spec.ts' };
	const names = (isOpen: boolean, more: object = {}) =>
		flattenTree('/app', children, new Set(), false, {
			isOpen: () => isOpen,
			patterns,
			...more,
		}).map(({ depth, entry: { path }, isExpanded, nested }) =>
			[
				'  '.repeat(depth),
				path.slice(5),
				nested ? ` (${nested})` : '',
				isExpanded ? ' open' : '',
			].join(''),
		);

	test('are out of the list until their file is opened', () => {
		expect(names(false)).toStrictEqual([
			'src',
			'a.ts (1)',
			'b.ts',
			'out.log',
		]);
		expect(names(true)).toStrictEqual([
			'src',
			'a.ts (1) open',
			'  a.spec.ts',
			'b.ts',
			'out.log',
		]);
	});

	test('what the project leaves out is listed with the hidden files only', () => {
		const isExcluded = (path: string) => path.endsWith('.log');

		expect(names(false, { isExcluded })).not.toContain('out.log');
		expect(
			flattenTree('/app', children, new Set(), true, {
				isExcluded,
				isOpen: () => false,
			}).map(({ entry: { path } }) => path),
		).toContain('/app/out.log');
	});

	test('the arrows open and close them, as they do a folder', () => {
		const closed = flattenTree('/app', children, new Set(), false, {
			isOpen: () => false,
			patterns,
		});
		const open = flattenTree('/app', children, new Set(), false, {
			isOpen: () => true,
			patterns,
		});

		expect(treeMove(closed, '/app/a.ts', 'ArrowRight')).toStrictEqual({
			path: '/app/a.ts',
			type: 'expand',
		});
		expect(treeMove(open, '/app/a.ts', 'ArrowRight')).toStrictEqual({
			path: '/app/a.spec.ts',
			type: 'focus',
		});
		expect(treeMove(open, '/app/a.spec.ts', 'ArrowLeft')).toStrictEqual({
			path: '/app/a.ts',
			type: 'focus',
		});
		expect(treeMove(open, '/app/a.ts', 'ArrowLeft')).toStrictEqual({
			path: '/app/a.ts',
			type: 'collapse',
		});
		expect(treeMove(closed, '/app/b.ts', 'ArrowRight')).toStrictEqual({
			type: 'none',
		});
	});
});
