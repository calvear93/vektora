import { describe, expect, test } from 'vitest';
import { type GraphCommit } from './git.model.ts';
import { findCommits, layoutGraph, readRefs } from './graph.model.ts';

const commit = (hash: string, ...parents: string[]): GraphCommit => ({
	author: 'me',
	date: '2026-12-22T10:00:00Z',
	hash,
	parents,
	refs: [],
	subject: hash,
});

const shape = (commits: GraphCommit[]) =>
	layoutGraph(commits).rows.map(
		({ column, commit: { hash }, down, through, up }) => ({
			column,
			down,
			hash,
			through,
			up,
		}),
	);

describe('the graph of the commits', () => {
	test('one line of history stays in one lane', () => {
		const graph = layoutGraph([
			commit('c', 'b'),
			commit('b', 'a'),
			commit('a'),
		]);

		expect(graph.width).toBe(1);
		expect(
			shape([commit('c', 'b'), commit('b', 'a'), commit('a')]),
		).toStrictEqual([
			{ column: 0, down: [0], hash: 'c', through: [], up: [] },
			{ column: 0, down: [0], hash: 'b', through: [], up: [0] },
			{ column: 0, down: [], hash: 'a', through: [], up: [0] },
		]);
	});

	test('a branch runs in its own lane until the commit it started from', () => {
		// main: m2 - m1 - base; feature: f1 - base
		const rows = shape([
			commit('m2', 'm1'),
			commit('f1', 'base'),
			commit('m1', 'base'),
			commit('base'),
		]);

		expect(rows[1]).toStrictEqual({
			column: 1,
			down: [1],
			hash: 'f1',
			through: [0],
			up: [],
		});
		// main joins the lane that already leads to the base
		expect(rows[2]).toMatchObject({ column: 0, down: [1], through: [1] });
		expect(rows[3]).toStrictEqual({
			column: 1,
			down: [],
			hash: 'base',
			through: [],
			up: [1],
		});
	});

	test('a merge sends a line to each of its parents, and they meet again', () => {
		const graph = layoutGraph([
			commit('merge', 'm1', 'f1'),
			commit('f1', 'base'),
			commit('m1', 'base'),
			commit('base'),
		]);
		const [merge, f1, m1, base] = graph.rows;

		expect(merge).toMatchObject({ column: 0, down: [0, 1], up: [] });
		expect(f1).toMatchObject({
			column: 1,
			down: [1],
			through: [0],
			up: [1],
		});
		expect(m1).toMatchObject({
			column: 0,
			down: [1],
			through: [1],
			up: [0],
		});
		expect(base).toMatchObject({ column: 1, down: [], up: [1] });
		expect(graph.width).toBe(2);
	});

	test('a lane that ended is used again', () => {
		const graph = layoutGraph([
			commit('a2', 'a1'),
			commit('b1', 'a1'),
			commit('a1', 'root'),
			commit('c1', 'root'),
			commit('root'),
		]);

		expect(graph.rows[3]).toMatchObject({
			column: 1,
			commit: { hash: 'c1' },
		});
		expect(graph.width).toBe(2);
	});

	test('commits whose parents are cut off draw no line to them twice', () => {
		const graph = layoutGraph([commit('b', 'gone'), commit('a', 'gone')]);

		expect(graph.rows[1]).toMatchObject({
			column: 1,
			down: [0],
			through: [0],
		});
	});

	test('nothing is a graph of nothing', () => {
		expect(layoutGraph([])).toStrictEqual({ rows: [], width: 0 });
	});
});

describe('what points at a commit', () => {
	const remotes = new Set(['origin/main']);

	test('the branch the folder is on comes first, then the others and the tags', () => {
		expect(
			readRefs(['HEAD', 'main', 'origin/main', 'tag: v1'], remotes),
		).toStrictEqual([
			{ kind: 'head', name: 'main' },
			{ kind: 'remote', name: 'origin/main' },
			{ kind: 'tag', name: 'v1' },
		]);
		expect(readRefs(['feature'], remotes)).toStrictEqual([
			{ kind: 'local', name: 'feature' },
		]);
	});

	test('a detached HEAD is named as it is', () => {
		expect(readRefs(['HEAD', 'tag: v2'], remotes)).toStrictEqual([
			{ kind: 'head', name: 'HEAD' },
			{ kind: 'tag', name: 'v2' },
		]);
	});
});

describe('looking for a commit', () => {
	const commits = [
		{
			author: 'Ana',
			date: '',
			hash: 'a1b2c3d4',
			parents: [],
			refs: ['HEAD', 'main'],
			subject: 'feat(users): read one user',
		},
		{
			author: 'Leo',
			date: '',
			hash: 'ffee0011',
			parents: [],
			refs: ['tag: v1'],
			subject: 'fix: user names',
		},
	];
	const found = (query: string) =>
		findCommits(commits, query).map(({ hash }) => hash);

	test('it is found by its message, its author, its hash or its names', () => {
		expect(found('user')).toStrictEqual(['a1b2c3d4', 'ffee0011']);
		expect(found('leo USER')).toStrictEqual(['ffee0011']);
		expect(found('a1b2')).toStrictEqual(['a1b2c3d4']);
		expect(found('v1')).toStrictEqual(['ffee0011']);
		expect(found('nobody')).toStrictEqual([]);
	});
});
