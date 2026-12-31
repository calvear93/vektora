import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { LiveSlider, STEP } from './LiveSlider.tsx';

describe('a slider the whole app follows', () => {
	// hooks
	beforeEach(() => void vi.useFakeTimers());
	afterEach(() => {
		cleanup();
		vi.useRealTimers();
	});

	const draw = () => {
		const onValueChange = vi.fn();
		const view = render(
			<LiveSlider
				aria-label='Room'
				max={100}
				min={0}
				onValueChange={onValueChange}
				value={10}
			/>,
		);
		const slider = screen.getByRole<HTMLInputElement>('slider');
		const move = (value: number) =>
			fireEvent.change(slider, { target: { value: String(value) } });

		return { move, onValueChange, slider, view };
	};

	// tests
	test('its handle goes at once, and the app a few times', () => {
		const { move, onValueChange, slider } = draw();

		for (const value of [20, 30, 40, 50]) move(value);

		expect(slider.value).toBe('50');
		expect(onValueChange.mock.calls).toEqual([[20]]);

		act(() => void vi.advanceTimersByTime(STEP));
		expect(onValueChange.mock.calls).toEqual([[20], [50]]);

		act(() => void vi.advanceTimersByTime(STEP));
		expect(onValueChange).toHaveBeenCalledTimes(2);
	});

	test('closed while it is dragged, its last place is told', () => {
		const { move, onValueChange, view } = draw();

		move(20);
		move(70);
		view.unmount();

		expect(onValueChange).toHaveBeenLastCalledWith(70);
	});
});
