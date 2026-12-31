import { describe, expect, test } from 'vitest';
import { type Pane } from '../workspace/tabs.model.ts';
import {
	goInto,
	isReachable,
	NO_VISITS,
	placeAt,
	placesOf,
	type Visit,
	visitKey,
	visitOf,
	type VisitTrail,
} from './visits.model.ts';

const terminal = (paneId: string): Visit => ({ paneId });
const file = (path: string, paneId = 'f'): Visit => ({ paneId, path });
const GIT: Visit = { view: 'git' };
const through = (...visits: Visit[]) =>
	visits.reduce<VisitTrail>(
		(trail, visit) => goInto(trail, visit),
		NO_VISITS,
	);
const PANES = new Set(['a', 'b', 'f']);

describe(goInto, () => {
	test('the same place again is not another one', () => {
		const trail = through(terminal('a'), file('C:/x.ts'));

		expect(goInto(trail, file('c:/X.ts', 'other'))).toBe(trail);
	});

	test('somewhere else after going back leaves behind what was ahead', () => {
		const trail = { ...through(terminal('a'), GIT, terminal('b')), at: 0 };

		expect(goInto(trail, file('x.ts'))).toStrictEqual({
			at: 1,
			visits: [terminal('a'), file('x.ts')],
		});
	});

	test('a place that is passed by gives way to the next one', () => {
		const passed = goInto(through(terminal('a')), GIT, true);

		expect(placeAt(passed, -1, PANES)).toBe(0);
		expect(goInto(passed, file('x.ts')).visits).toStrictEqual([
			terminal('a'),
			file('x.ts'),
		]);
		// back where it was, nothing was gone to
		expect(goInto(passed, terminal('a')).visits).toStrictEqual([
			terminal('a'),
		]);
	});

	test('only the last ones are kept', () => {
		const trail = through(
			...Array.from({ length: 70 }, (_, at) => file(`${at}.ts`)),
		);

		expect(trail.visits).toHaveLength(60);
		expect(trail.at).toBe(59);
		expect(trail.visits[0]).toStrictEqual(file('10.ts'));
	});
});

describe(placeAt, () => {
	test('what ran and is gone is passed over, a file is opened again', () => {
		const trail = through(
			file('x.ts', 'closed'),
			terminal('closed'),
			terminal('a'),
		);

		expect(placeAt(trail, -1, PANES)).toBe(0);
		expect(placeAt(trail, 1, PANES)).toBeUndefined();
	});

	test('with what was between gone, the same place is not gone to', () => {
		const trail = through(terminal('a'), terminal('closed'), terminal('a'));

		expect(placeAt(trail, -1, PANES)).toBeUndefined();
	});
});

test('a draft that was closed is gone for good', () => {
	expect(isReachable(file('untitled:/request.http', 'closed'), PANES)).toBe(
		false,
	);
	expect(isReachable(file('untitled:/request.http'), PANES)).toBe(true);
});

test('the client of requests is where its request is', () => {
	const tab = { id: '1', index: 2, name: 'get', path: 'a.http' };
	const pane = {
		api: { activeId: '1', tabs: [{ ...tab, kind: 'request' }] },
		id: 'h',
		kind: 'http',
	} as unknown as Pane;

	expect(visitKey(visitOf(pane))).toBe('request:request:2:a.http');
});

test('the places to choose from: where it is, then the last ones, each once', () => {
	const trail = {
		...through(terminal('a'), GIT, terminal('a'), terminal('b')),
		at: 1,
	};

	expect(placesOf(trail, PANES)).toStrictEqual([1, 3, 2]);
});
