import { type Terminal } from '@xterm/xterm';
import { describe, expect, test, vi } from 'vitest';
import { remeasureLetters } from './remeasure.ts';

describe('a terminal that comes back on show', () => {
	test('measures its letters again and draws all its rows', () => {
		const handleCharSizeChanged = vi.fn();
		const refresh = vi.fn();

		remeasureLetters({
			_core: {
				_renderService: { _renderer: { value: { handleCharSizeChanged } } },
			},
			refresh,
			rows: 24,
		} as unknown as Terminal);

		expect(handleCharSizeChanged).toHaveBeenCalledOnce();
		expect(refresh).toHaveBeenCalledWith(0, 23);
	});

	test('one that is drawn in a way that keeps no widths is left alone', () => {
		const refresh = vi.fn();

		remeasureLetters({ refresh, rows: 24 } as unknown as Terminal);
		remeasureLetters({
			_core: { _renderService: { _renderer: { value: {} } } },
			refresh,
			rows: 24,
		} as unknown as Terminal);

		expect(refresh).not.toHaveBeenCalled();
	});
});
