import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createResizePace, SETTLED } from './resize.pace.ts';

describe('the size of a terminal', () => {
	// hooks
	beforeEach(() => vi.useFakeTimers());

	afterEach(() => vi.useRealTimers());

	// tests
	test('is taken at once when it changes one time', () => {
		const fit = vi.fn<() => void>();

		createResizePace(fit).change();
		expect(fit).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1);
		expect(fit).toHaveBeenCalledOnce();
	});

	test('is taken when it settles while an edge is dragged', () => {
		const fit = vi.fn<() => void>();
		const pace = createResizePace(fit);

		for (let step = 0; step < 50; step += 1) {
			pace.change();
			vi.advanceTimersByTime(16);
		}
		expect(fit).toHaveBeenCalledOnce();
		vi.advanceTimersByTime(SETTLED);
		expect(fit).toHaveBeenCalledTimes(2);
	});

	test('is not taken by one that is not there any more', () => {
		const fit = vi.fn<() => void>();
		const pace = createResizePace(fit);

		pace.change();
		pace.cancel();
		vi.advanceTimersByTime(SETTLED);

		expect(fit).not.toHaveBeenCalled();
	});
});
