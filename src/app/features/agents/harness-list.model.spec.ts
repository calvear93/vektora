import { describe, expect, test } from 'vitest';
import { type Harness } from '../../ipc/ipc.model.ts';
import {
	filterHarnesses,
	type HarnessFilter,
	pageOf,
	rootsOf,
	runningOf,
} from './harness-list.model.ts';

const harness = (id: string, root = '~/work', isRoot = false): Harness => ({
	id,
	avatar: '',
	mark: '',
	color: '',
	commands: [],
	description: `of ${id}`,
	icon: '',
	isRoot,
	name: id,
	panel: null,
	path: `${root}/${id}`,
	root,
	shortcuts: [],
});

const ALL = [
	harness('a'),
	harness('b', '~/own'),
	harness('c'),
	harness('d', '~/alone/d', true),
];
const ids = (filter: HarnessFilter, search = '') =>
	filterHarnesses(ALL, {
		filter,
		pinned: ['c', 'gone', 'b'],
		running: new Map([['a', 2]]),
		search,
	}).map(({ id }) => id);

describe('harness list', () => {
	// tests
	test('the pinned go first, in their order', () => {
		expect(ids('all')).toStrictEqual(['c', 'b', 'a', 'd']);
	});

	test.each<[HarnessFilter, string[]]>([
		['pinned', ['c', 'b']],
		['open', ['a']],
		['root:~/work', ['c', 'a']],
	])('filters by %s', (filter, expected) => {
		expect(ids(filter)).toStrictEqual(expected);
	});

	test('what is typed narrows what the filter lets through', () => {
		expect(ids('pinned', 'of b')).toStrictEqual(['b']);
	});

	test('counts the agents open of each', () => {
		const pane = (harnessId: string) => ({ agent: { harnessId } });

		expect([...runningOf([pane('a'), {}, pane('b'), pane('a')])]).toEqual([
			['a', 2],
			['b', 1],
		]);
	});

	test('a folder that is itself a harness is not one to filter by', () => {
		expect(rootsOf(ALL)).toStrictEqual(['~/work', '~/own']);
	});

	test('gives a page, and the last one past the end', () => {
		const items = [1, 2, 3, 4, 5];

		expect(pageOf(items, 1, 2)).toStrictEqual({
			items: [1, 2],
			page: 1,
			pages: 3,
		});
		expect(pageOf(items, 9, 2)).toStrictEqual({
			items: [5],
			page: 3,
			pages: 3,
		});
		expect(pageOf([], 1, 2).pages).toBe(1);
	});
});
