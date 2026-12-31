import { describe, expect, test } from 'vitest';
import { signOf, signOfMany } from './tab-sign.model.ts';

const sign = (facts: Partial<Parameters<typeof signOf>[0]>) =>
	signOf({ asks: [], statuses: [], ...facts });

describe(signOf, () => {
	test('a tab with nothing to say has none', () => {
		expect(sign({})).toBeUndefined();
		expect(sign({ statuses: ['idle'] })).toBeUndefined();
		expect(sign({ statuses: ['running', 'starting'] })).toBeUndefined();
	});

	test('a question and a permission are told apart when it is known', () => {
		expect(sign({ asks: ['question'], statuses: ['waiting'] })).toBe(
			'question',
		);
		expect(sign({ asks: ['command'], statuses: ['waiting'] })).toBe(
			'permission',
		);
		expect(sign({ asks: ['plan'] })).toBe('permission');
		expect(sign({ statuses: ['waiting'] })).toBe('question');
		expect(sign({ isLeave: true, statuses: ['waiting'] })).toBe(
			'permission',
		);
	});

	test('what waits for the person goes before what works, and that before what is done', () => {
		expect(sign({ statuses: ['working', 'waiting'] })).toBe('question');
		expect(sign({ statuses: ['working'], wanted: 'error' })).toBe('error');
		expect(sign({ statuses: ['working', 'idle'], wanted: 'done' })).toBe(
			'working',
		);
		expect(sign({ statuses: ['idle'], wanted: 'done' })).toBe('done');
	});

	test('a plain terminal tells how what ran in it ended', () => {
		expect(sign({ wanted: 'done' })).toBe('done');
		expect(sign({ wanted: 'error' })).toBe('error');
	});

	test('one is over once all its agents are', () => {
		expect(sign({ statuses: ['ended', 'error'] })).toBe('ended');
		expect(sign({ statuses: ['ended', 'idle'] })).toBeUndefined();
	});
});

describe(signOfMany, () => {
	test('a folded group says what asks most of the person', () => {
		expect(signOfMany(['done', 'working', undefined, 'permission'])).toBe(
			'permission',
		);
		expect(signOfMany(['done', 'working'])).toBe('working');
		expect(signOfMany(['ended', undefined])).toBeUndefined();
	});
});
