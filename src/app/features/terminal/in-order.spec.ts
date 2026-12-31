import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { inOrder } from './in-order.ts';

// each wait ends as soon as nothing else is left to do: a busy computer changes nothing
beforeEach(() => {
	vi.useFakeTimers();
	vi.setTimerTickMode('nextTimerAsync');
});
afterEach(() => {
	vi.useRealTimers();
});

/** A core that takes longer with the first thing it is given than with the rest. */
const slowFirst = () => {
	const got: string[] = [];
	let count = 0;

	return {
		got,
		write: async (data: string) => {
			await new Promise((done) => setTimeout(done, count++ ? 1 : 20));
			got.push(data);
		},
	};
};
const rest = () => new Promise((done) => setTimeout(done, 60));

test('keeps the order of the keys when the first ones take longer', async () => {
	const { got, write } = slowFirst();
	const type = inOrder(write);

	for (const key of 'claude') type(key);
	await rest();

	expect(got.join('')).toBe('claude');
	// what was typed while the first was on its way goes together
	expect(got).toEqual(['c', 'laude']);
});

test('goes on after one that failed', async () => {
	const got: string[] = [];
	const type = inOrder((data) => {
		if (data === 'a') return Promise.reject(new Error('it ended'));
		got.push(data);

		return Promise.resolve();
	});

	type('a');
	type('b');
	await rest();
	type('c');
	await rest();

	expect(got).toEqual(['b', 'c']);
});
