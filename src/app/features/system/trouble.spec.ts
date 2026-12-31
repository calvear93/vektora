import { beforeEach, describe, expect, test, vi } from 'vitest';
import { LONG_STOP, noteTrouble, watchStops } from './trouble.ts';

const troubleNote = vi.fn(() => Promise.resolve());

vi.mock('../../ipc/ipc.ts', () => ({ ipc: () => ({ troubleNote }) }));

describe('what goes wrong with how the app is drawn', () => {
	// hooks
	beforeEach(() => troubleNote.mockClear());

	// tests
	test('the same told at once by many is kept once, with how much was open', () => {
		document.body.innerHTML =
			'<i role="tab"></i><i role="tab"></i><i class="xterm"></i>';

		expect(noteTrouble({ kind: 'context' }, 100_000)).toBe(true);
		expect(noteTrouble({ kind: 'context' }, 101_000)).toBe(false);
		expect(noteTrouble({ kind: 'process' }, 101_000)).toBe(true);
		expect(noteTrouble({ kind: 'context' }, 106_000)).toBe(true);
		expect(troubleNote).toHaveBeenCalledTimes(3);
		expect(troubleNote).toHaveBeenNthCalledWith(1, {
			at: 100_000,
			kind: 'context',
			shown: 1,
			tabs: 2,
		});
	});

	test('only a long stop is told', () => {
		let tell: (entries: number[]) => void = () => undefined;
		const disconnect = vi.fn();

		vi.stubGlobal(
			'PerformanceObserver',
			class {
				static supportedEntryTypes = ['longtask'];
				constructor(
					heard: (list: {
						getEntries: () => Array<{ duration: number }>;
					}) => void,
				) {
					tell = (entries) =>
						heard({
							getEntries: () =>
								entries.map((duration) => ({ duration })),
						});
				}
				disconnect = disconnect;
				observe = () => undefined;
			},
		);

		const stop = watchStops();

		tell([60, LONG_STOP - 1]);
		expect(troubleNote).not.toHaveBeenCalled();
		tell([60, LONG_STOP + 0.4]);
		expect(troubleNote).toHaveBeenCalledWith(
			expect.objectContaining({ kind: 'stall', ms: LONG_STOP }),
		);
		stop();
		expect(disconnect).toHaveBeenCalled();
		vi.unstubAllGlobals();
	});
});
