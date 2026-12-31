import { afterEach, describe, expect, test, vi } from 'vitest';
import { glideNow, readSmoothScroll } from './glide.ts';

const root = document.documentElement;

describe('how a terminal moves with the wheel', () => {
	// hooks
	afterEach(() => {
		delete root.dataset.motion;
		delete root.dataset.smoothScroll;
		vi.unstubAllGlobals();
	});

	const system = (isReduced: boolean) =>
		vi.stubGlobal('matchMedia', () => ({ matches: isReduced }));

	// tests
	test('it glides as the system does, unless the settings say', () => {
		system(false);
		expect(glideNow()).toBeGreaterThan(0);
		system(true);
		expect(glideNow()).toBe(0);

		root.dataset.smoothScroll = 'on';
		expect(glideNow()).toBeGreaterThan(0);

		system(false);
		root.dataset.smoothScroll = 'off';
		expect(glideNow()).toBe(0);
	});

	test('less motion wins over it', () => {
		root.dataset.smoothScroll = 'on';
		root.dataset.motion = 'reduce';
		expect(glideNow()).toBe(0);
	});

	test('what is not a choice is the one of the system', () => {
		expect(readSmoothScroll('sideways')).toBe('system');
		expect(readSmoothScroll(undefined)).toBe('system');
	});
});
