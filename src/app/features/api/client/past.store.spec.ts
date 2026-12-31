import { createStore } from 'jotai';
import { beforeEach, describe, expect, test } from 'vitest';
import {
	byDay,
	PAST_SIZE,
	pastRequestsAtom,
	readPast,
	rememberRequestAtom,
} from './past.store.ts';

const past = (id: string, at: number) => ({
	id,
	at,
	method: 'GET',
	ms: 1,
	name: id,
	path: '/a.http',
	status: 200,
	url: 'https://a.dev',
});

describe('history of requests', () => {
	beforeEach(() => localStorage.clear());

	test('what is kept has what was asked and how it went, and no body', () => {
		const store = createStore();

		store.set(rememberRequestAtom, {
			id: 'one',
			method: 'POST',
			name: 'login',
			path: '/a.http',
			url: 'https://a.dev/{{secret:KEY}}',
			steps: [
				{
					error: null,
					index: 0,
					logs: [],
					name: 'login',
					reused: false,
					saved: [],
					tests: [],
					response: {
						body: 'the body of the answer',
						elapsedMs: 12,
						firstByteMs: 10,
						headers: [['set-cookie', 'session=1']],
						redacted: 0,
						size: 22,
						status: 201,
						truncated: false,
					},
					sent: {
						headers: [['Authorization', '[secret:KEY]']],
						method: 'POST',
						url: 'https://a.dev/[secret:KEY]',
					},
				},
			],
		});

		expect(store.get(pastRequestsAtom)).toMatchObject([
			{ ms: 12, status: 201, url: 'https://a.dev/[secret:KEY]' },
		]);

		const kept = JSON.stringify(localStorage);

		expect(kept).toContain('login');
		expect(kept).not.toContain('the body of the answer');
		expect(kept).not.toContain('session=1');
	});

	test('what is damaged is left out, and there is a limit', () => {
		expect(readPast('x')).toStrictEqual([]);
		expect(readPast([null, { id: 1 }, past('a', 1)])).toHaveLength(1);
		expect(
			readPast(
				Array.from({ length: PAST_SIZE + 5 }, (_, at) =>
					past(String(at), at),
				),
			),
		).toHaveLength(PAST_SIZE);
	});

	test('they are told by days', () => {
		const noon = new Date(2026, 5, 2, 12).getTime();
		const days = byDay([
			past('a', noon),
			past('b', noon - 3_600_000),
			past('c', noon - 86_400_000),
		]);

		expect(days.map(({ requests }) => requests.length)).toStrictEqual([
			2, 1,
		]);
	});
});
