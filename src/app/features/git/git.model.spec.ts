import { describe, expect, test } from 'vitest';
import {
	agoOf,
	canCommit,
	fileFolder,
	fileName,
	type GitFile,
	type GitStatus,
	stagedFiles,
	stateLetter,
	stateTone,
	syncStep,
	unstagedFiles,
	unstagedPaths,
} from './git.model.ts';

const file = (path: string, changes: Partial<GitFile> = {}): GitFile => ({
	conflict: false,
	conflictKind: null,
	originalPath: null,
	path,
	staged: null,
	unstaged: null,
	...changes,
});

const status = (
	files: GitFile[],
	changes: Partial<GitStatus> = {},
): GitStatus => ({
	ahead: 0,
	behind: 0,
	branch: 'main',
	detached: false,
	files,
	head: 'abc',
	operation: null,
	root: '/repo',
	untrusted: [],
	upstream: null,
	...changes,
});

describe('git', () => {
	test('a file with both kinds of changes is staged and unstaged', () => {
		const state = status([
			file('staged.ts', { staged: 'added' }),
			file('both.ts', { staged: 'modified', unstaged: 'modified' }),
			file('changed.ts', { unstaged: 'deleted' }),
			file('new.ts', { unstaged: 'untracked' }),
		]);

		expect(stagedFiles(state).map(({ path }) => path)).toStrictEqual([
			'staged.ts',
			'both.ts',
		]);
		expect(unstagedFiles(state).map(({ path }) => path)).toStrictEqual([
			'both.ts',
			'changed.ts',
			'new.ts',
		]);
	});

	test('a path is a name in a folder', () => {
		expect(fileName('src/app/main page.tsx')).toBe('main page.tsx');
		expect(fileFolder('src/app/main page.tsx')).toBe('src/app');
		expect(fileName('readme.md')).toBe('readme.md');
		expect(fileFolder('readme.md')).toBe('');
	});

	test('each state has its letter and its tone', () => {
		expect(
			(
				[
					'added',
					'modified',
					'deleted',
					'renamed',
					'untracked',
				] as const
			).map((state) => [stateLetter(state), stateTone(state)]),
		).toStrictEqual([
			['A', 'success'],
			['M', 'warning'],
			['D', 'danger'],
			['R', 'info'],
			['U', 'success'],
		]);
		expect(stateTone(null)).toBe('neutral');
		// a state a newer core could tell
		expect(stateTone('copied' as never)).toBe('neutral');
	});

	test('a commit needs something staged and a message', () => {
		const staged = status([file('a.ts', { staged: 'modified' })]);

		expect(canCommit(staged, 'fix: a')).toBe(true);
		expect(canCommit(staged, '  \n')).toBe(false);
		expect(
			canCommit(
				// nothing staged: every change is what is committed
				status([file('a.ts', { unstaged: 'modified' })]),
				'fix: a',
			),
		).toBe(true);
		expect(canCommit(status([]), 'fix: a')).toBe(false);
		expect(canCommit(null, 'fix: a')).toBe(false);
	});

	test('nothing is committed while a merge is not settled', () => {
		const state = status([
			file('a.ts', { staged: 'modified' }),
			file('clash.ts', { conflict: true, unstaged: 'modified' }),
		]);

		expect(canCommit(state, 'fix: a')).toBe(false);
	});

	test('what is worth doing with the remote: bring before sending', () => {
		const upstream = 'origin/main';

		expect(syncStep(status([], { ahead: 2 }))).toBe('publish');
		expect(syncStep(status([], { upstream }))).toBe('fetch');
		expect(syncStep(status([], { ahead: 2, upstream }))).toBe('push');
		expect(syncStep(status([], { ahead: 2, behind: 1, upstream }))).toBe(
			'pull',
		);
		expect(syncStep(status([], { branch: null, detached: true }))).toBe(
			'fetch',
		);
	});

	test('how long ago something was is told in its longest unit', () => {
		const now = Date.parse('2026-12-25T12:00:00Z');
		const ago = (date: string) => agoOf(date, 'en', now);

		expect(ago('2026-12-25T11:59:40Z')).toBe('now');
		expect(ago('2026-12-25T11:15:00Z')).toBe('45 min. ago');
		expect(ago('2026-12-25T09:00:00Z')).toBe('3 hr. ago');
		expect(ago('2026-12-24T10:00:00Z')).toBe('yesterday');
		expect(ago('2026-12-05T12:00:00Z')).toBe('2 wk. ago');
		expect(ago('2024-06-01T12:00:00Z')).toBe('2 yr. ago');
		expect(ago('nothing')).toBe('');
	});
});

describe('unstagedPaths', () => {
	test('a renamed file leaves what is staged with the name it had', () => {
		expect(
			unstagedPaths([
				{ originalPath: null, path: 'a.ts' },
				{ originalPath: 'old/b.ts', path: 'new/b.ts' },
			]),
		).toEqual(['a.ts', 'new/b.ts', 'old/b.ts']);
	});
});
