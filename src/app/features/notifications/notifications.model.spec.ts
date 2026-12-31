import { describe, expect, test } from 'vitest';
import {
	addNotice,
	elapsed,
	followTabs,
	isCalling,
	isPending,
	type Notice,
	noticeDays,
	noticeRows,
	NOTICES_KEPT,
	readNotices,
	settleNotices,
} from './notifications.model.ts';

const notice = (id: string, given: Partial<Notice> = {}): Notice => ({
	id,
	at: 0,
	title: id,
	tone: 'info',
	...given,
});

const ids = (notices: readonly Notice[]) => notices.map(({ id }) => id);
const waiting = (notices: readonly Notice[]) => ids(notices.filter(isPending));

describe('the subagents that ended', () => {
	const kept = [
		notice('w2', { tabId: 't1', worker: 'Plan' }),
		notice('a', { tabId: 't1' }),
		notice('w1', { tabId: 't1', worker: 'Explore' }),
		notice('x', { tabId: 't2', worker: 'Explore' }),
	];

	test('are one row for each tab, where the last one is', () => {
		expect(
			noticeRows(kept).map(({ notice: one, workers }) => [
				one.id,
				workers && ids(workers),
			]),
		).toStrictEqual([
			['w2', ['w2', 'w1']],
			['a', undefined],
			['x', ['x']],
		]);
	});

	test('call for nobody, and are not the last word on their agent', () => {
		expect(ids(kept.filter(isCalling))).toStrictEqual(['a']);
		expect(
			waiting(
				addNotice(
					[notice('ask', { tabId: 't1' })],
					notice('w', { tabId: 't1', worker: 'Plan' }),
				),
			),
		).toStrictEqual(['w', 'ask']);
	});
});

describe('addNotice', () => {
	test('puts the newest first', () => {
		expect(ids(addNotice([notice('a')], notice('b')))).toStrictEqual([
			'b',
			'a',
		]);
	});

	test('leaves seen the one before of its tab, which stays', () => {
		const kept = addNotice(
			[notice('a', { tabId: 't1' }), notice('c', { tabId: 't2' })],
			notice('d', { at: 9, tabId: 't1' }),
		);

		expect(ids(kept)).toStrictEqual(['d', 'a', 'c']);
		expect(waiting(kept)).toStrictEqual(['d', 'c']);
		expect(kept[1].readAt).toBe(9);
	});

	test('one about no tab changes no other', () => {
		expect(waiting(addNotice([notice('a')], notice('b')))).toStrictEqual([
			'b',
			'a',
		]);
	});

	test('a run is told once', () => {
		const before = [notice('a', { runId: 'r1' })];

		expect(addNotice(before, notice('b', { runId: 'r1' }))).toBe(before);
	});

	test('lets the oldest go', () => {
		const many = Array.from({ length: NOTICES_KEPT }, (_, at) =>
			notice(`n${at}`),
		);
		const kept = addNotice(many, notice('new'));

		expect(kept).toHaveLength(NOTICES_KEPT);
		expect(kept.at(-1)?.id).toBe(`n${NOTICES_KEPT - 2}`);
	});
});

describe('in the next run of the app', () => {
	const before = [
		notice('back', { at: 5, paneId: 'p', tabId: 'old' }),
		notice('gone', { at: 5, tabId: 'gone' }),
		notice('task', { at: 5, runId: 'r' }),
		notice('other', { at: 25, tabId: 'else' }),
	];
	const followed = followTabs(before, new Map([['old', 'new']]), 21);

	test('a notice goes with its tab, that has another id', () => {
		expect(followed[0]).toMatchObject({ paneId: undefined, tabId: 'new' });
	});

	test('one whose tab did not come back is history', () => {
		expect(waiting(settleNotices(followed, 20, 30))).toStrictEqual([
			'back',
			'task',
			'other',
		]);
	});
});

describe('readNotices', () => {
	test('trusts nothing of what was kept', () => {
		expect(readNotices('x')).toStrictEqual([]);
		expect(
			ids(
				readNotices([
					null,
					4,
					{ id: 'a' },
					{ at: 'x', id: 'b', title: 'B' },
					{ at: 1, id: 'c', title: 'C', tone: 'loud' },
				]),
			),
		).toStrictEqual(['c']);
		expect(
			readNotices([{ at: 1, id: 'c', title: 'C', tone: 'loud' }])[0].tone,
		).toBe('info');
	});
});

describe('noticeDays', () => {
	test('parts them by the day of the person', () => {
		const at = (day: number, hour: number) =>
			new Date(2026, 4, day, hour).getTime();
		const days = noticeDays([
			notice('a', { at: at(3, 1) }),
			notice('b', { at: at(2, 23) }),
			notice('c', { at: at(2, 0) }),
		]);

		expect(days.map(({ notices }) => ids(notices))).toStrictEqual([
			['a'],
			['b', 'c'],
		]);
		expect(days[1].day).toBe(at(2, 0));
	});
});

describe('elapsed', () => {
	test('says it in the unit that is shortest', () => {
		expect(elapsed(0, 20_000)).toStrictEqual([-20, 'second']);
		expect(elapsed(0, 5 * 60_000)).toStrictEqual([-5, 'minute']);
		expect(elapsed(0, 3 * 3_600_000)).toStrictEqual([-3, 'hour']);
		expect(elapsed(0, 2 * 86_400_000)).toStrictEqual([-2, 'day']);
	});

	test('a clock that went back is no time ago', () => {
		expect(elapsed(5000, 0)).toStrictEqual([-0, 'second']);
	});
});
