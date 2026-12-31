import { describe, expect, test } from 'vitest';
import { parseHttpFile } from '../../viewers/http/http.model.ts';
import {
	activeTab,
	type ApiTab,
	closeTabs,
	followChange,
	isSameOpen,
	moveTab,
	NOTHING_OPEN,
	openTab,
	placeOf,
	readOpen,
} from './api-tabs.model.ts';
import { placesMoved, placesRemoved } from './request-move.model.ts';

const tab = (id: string, more: Partial<ApiTab> = {}): ApiTab => ({
	id,
	index: 0,
	kind: 'request',
	name: id,
	path: `/${id}.http`,
	...more,
});
const open = (...ids: string[]) => ({
	activeId: ids[0],
	tabs: ids.map((id) => tab(id)),
});
const ids = ({ tabs }: { tabs: readonly ApiTab[] }) => tabs.map(({ id }) => id);
const requestsOf = (text: string) => parseHttpFile(text).requests;

describe('api tabs', () => {
	test('the same request is opened once, and a look gives way to the next', () => {
		const looked = openTab(open('a'), tab('b', { isPreview: true }));
		const next = openTab(looked, tab('c', { isPreview: true }));

		expect(ids(next)).toStrictEqual(['a', 'c']);

		const again = openTab(next, tab('x', { path: '/c.http' }));

		expect(ids(again)).toStrictEqual(['a', 'c']);
		expect(activeTab(again)?.isPreview).toBeUndefined();
		// its text is something else to look at
		expect(
			ids(openTab(again, tab('t', { kind: 'text', path: '/c.http' }))),
		).toStrictEqual(['a', 'c', 't']);
	});

	test('closing the one on show goes to the one after it, or to the last', () => {
		const three = { ...open('a', 'b', 'c'), activeId: 'b' };

		expect(closeTabs(three, new Set(['b'])).activeId).toBe('c');
		expect(closeTabs(three, new Set(['b', 'c'])).activeId).toBe('a');
		expect(closeTabs(three, new Set(['a'])).activeId).toBe('b');
		expect(
			closeTabs(three, new Set(['a', 'b', 'c'])).activeId,
		).toBeUndefined();
	});

	test('a tab moves among the others', () => {
		expect(ids(moveTab(open('a', 'b', 'c'), 'a', 2))).toStrictEqual([
			'b',
			'c',
			'a',
		]);
		expect(ids(moveTab(open('a', 'b'), 'z', 0))).toStrictEqual(['a', 'b']);
	});

	test('a request is found by its name when others were put before it', () => {
		const requests = requestsOf(
			'### new\nGET https://a.dev\n\n### one\nGET https://b.dev\n',
		);

		expect(placeOf(tab('one'), requests)).toBe(1);
		expect(placeOf(tab('gone'), requests)).toBe(-1);
	});

	test('a request with no title keeps its tab while its address is typed', () => {
		const before = {
			activeId: 'a',
			tabs: [tab('a', { name: 'GET https://a.dev' })],
		};
		const after = followChange(
			before,
			'/a.http',
			requestsOf('GET https://a.dev/users\n'),
		);

		expect(after.tabs[0].name).toBe('GET https://a.dev/users');
	});

	test('a request taken away closes its tab, and moves the ones after it', () => {
		const path = '/a.http';
		const before = {
			activeId: 'one',
			tabs: [
				tab('one', { path }),
				tab('two', { index: 1, path }),
				tab('other', { index: 1 }),
			],
		};
		const after = followChange(
			before,
			path,
			requestsOf('### two\nGET https://b.dev\n'),
			placesRemoved(0),
		);

		expect(ids(after)).toStrictEqual(['two', 'other']);
		expect(after.tabs.map(({ index }) => index)).toStrictEqual([0, 1]);
		expect(after.activeId).toBe('two');
	});

	test('a request that moves keeps its tab', () => {
		const path = '/a.http';
		const before = {
			activeId: 'one',
			tabs: [tab('one', { path }), tab('two', { index: 1, path })],
		};
		const after = followChange(
			before,
			path,
			requestsOf(
				'### two\nGET https://b.dev\n\n### one\nGET https://a.dev\n',
			),
			placesMoved(0, 2),
		);

		expect(
			after.tabs.map(({ index, name }) => [name, index]),
		).toStrictEqual([
			['one', 1],
			['two', 0],
		]);
		expect(after.activeId).toBe('one');
	});

	test('what was kept is read with nothing trusted', () => {
		expect(readOpen(null)).toStrictEqual(NOTHING_OPEN);
		expect(readOpen({ tabs: 'x' })).toStrictEqual(NOTHING_OPEN);
		expect(
			ids(readOpen({ tabs: [null, { id: 'a' }, tab('b'), tab('c')] })),
		).toStrictEqual(['b', 'c']);
	});
});

test('what is open is the same when it says the same, however it was made', () => {
	const tab = {
		id: 'a',
		index: 0,
		kind: 'request',
		name: 'one',
		path: 'x.http',
	} as const;
	const open = { activeId: 'a', tabs: [tab] };

	expect(isSameOpen(open, { activeId: 'a', tabs: [{ ...tab }] })).toBe(true);
	expect(isSameOpen(undefined, open)).toBe(false);
	expect(isSameOpen(open, { activeId: 'a', tabs: [] })).toBe(false);
	expect(isSameOpen(open, { tabs: [tab] })).toBe(false);
	expect(
		isSameOpen(open, { activeId: 'a', tabs: [{ ...tab, name: 'two' }] }),
	).toBe(false);
	expect(
		isSameOpen(open, {
			activeId: 'a',
			tabs: [{ ...tab, isPreview: true }],
		}),
	).toBe(false);
});
