import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { blinkCursor } from './cursor-blink.model.ts';

describe('blinkCursor', () => {
	const element = document.createElement('div');
	const input = document.createElement('textarea');
	const isOff = () => element.dataset.cursorOff !== undefined;

	beforeEach(() => {
		vi.useFakeTimers();
		element.append(input);
		document.body.append(element);
	});
	afterEach(() => {
		vi.useRealTimers();
		input.blur();
		element.remove();
	});

	test('blinks only while the terminal has the keyboard', () => {
		const blink = blinkCursor(element);

		vi.advanceTimersByTime(3000);
		expect(isOff()).toBe(false);

		input.focus();
		vi.advanceTimersByTime(600);
		expect(isOff()).toBe(true);
		vi.advanceTimersByTime(530);
		expect(isOff()).toBe(false);

		vi.advanceTimersByTime(530);
		input.blur();
		expect(isOff()).toBe(false);
		vi.advanceTimersByTime(3000);
		expect(isOff()).toBe(false);
		blink.dispose();
	});

	test('stays on while the person types', () => {
		const blink = blinkCursor(element);

		input.focus();

		for (let key = 0; key < 10; key += 1) {
			vi.advanceTimersByTime(300);
			blink.wake();
			expect(isOff()).toBe(false);
		}

		blink.dispose();
		vi.advanceTimersByTime(3000);
		expect(isOff()).toBe(false);
	});
});
