import { describe, expect, test } from 'vitest';
import {
	groupBranches,
	isRefName,
	RECENT,
	withoutRemote,
} from './branch.model.ts';
import { type GitBranch } from './git.model.ts';

const branch = (name: string, changes: Partial<GitBranch> = {}): GitBranch => ({
	ahead: 0,
	behind: 0,
	current: false,
	date: '2026-12-01T10:00:00Z',
	gone: false,
	name,
	remote: false,
	subject: '',
	upstream: null,
	...changes,
});

const names = (groups: ReturnType<typeof groupBranches>) =>
	groups.map(({ branches, id }) => [id, ...branches.map(({ name }) => name)]);

describe('branches', () => {
	test('the current one is first, then the ones worked on lately', () => {
		expect(
			names(
				groupBranches([
					branch('old', { date: '2026-01-01T10:00:00Z' }),
					branch('new', { date: '2026-12-20T10:00:00Z' }),
					branch('main', {
						current: true,
						date: '2026-02-01T10:00:00Z',
						upstream: 'origin/main',
					}),
					branch('origin/main', { remote: true }),
					branch('origin/other', { remote: true }),
				]),
			),
		).toStrictEqual([
			['local', 'main', 'new', 'old'],
			// `origin/main` is the one `main` follows
			['remote', 'origin/other'],
		]);
	});

	test('with many, the recent ones are told apart and none is twice', () => {
		const many = Array.from({ length: 9 }, (_, day) =>
			branch(`b${9 - day}`, { date: `2026-12-0${day + 1}T10:00:00Z` }),
		);
		const groups = groupBranches(many);

		expect(names(groups)).toStrictEqual([
			['recent', 'b1', 'b2', 'b3', 'b4', 'b5'],
			['local', 'b6', 'b7', 'b8', 'b9'],
		]);
		expect(groups[0].branches).toHaveLength(RECENT);
	});

	test('what is looked for comes closest first', () => {
		const all = [
			branch('feature/tabs-look'),
			branch('tabs'),
			branch('fix/old-tabs'),
			branch('tabs-drag'),
			branch('origin/tabs-remote', { remote: true }),
			branch('main'),
		];

		expect(names(groupBranches(all, 'Tabs'))).toStrictEqual([
			[
				'found',
				'tabs',
				'tabs-drag',
				'feature/tabs-look',
				'origin/tabs-remote',
				'fix/old-tabs',
			],
		]);
		expect(names(groupBranches(all, 'look feature'))).toStrictEqual([
			['found', 'feature/tabs-look'],
		]);
		expect(groupBranches(all, 'nothing')).toStrictEqual([]);
	});

	test('a name git refuses is refused before it is asked', () => {
		for (const name of ['main', 'feature/x', 'v1.2.0', 'ñandú'])
			expect(isRefName(name), name).toBe(true);

		for (const name of [
			'',
			'-x',
			'a b',
			'a..b',
			'a/',
			'/a',
			'a//b',
			'.a',
			'a/.b',
			'a.lock',
			'a~1',
			'a^',
			'a:b',
			'a\\b',
			'a@{1}',
			'@',
			'a.',
		])
			expect(isRefName(name), name).toBe(false);
	});

	test('a remote branch is named without its remote', () => {
		expect(withoutRemote('origin/feature/x')).toBe('feature/x');
	});
});
