import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { paceAnimations, paceSmooth } from './pace.ts';

const animationOf = (iterations: number) => {
	const animation = {
		currentTime: 0 as number | null,
		playState: 'running',
		effect: {
			target: null as Element | null,
			getTiming: () => ({ iterations }),
		},
		pause: () => {
			animation.playState = 'paused';
		},
		play: () => {
			animation.playState = 'running';
		},
	};

	return animation;
};
const startsIn = (
	element: HTMLElement,
	...animations: Array<ReturnType<typeof animationOf>>
) => {
	for (const { effect } of animations) effect.target = element;
	element.getAnimations = () => animations as unknown as Animation[];
	document.body.append(element);
	element.dispatchEvent(new Event('animationstart', { bubbles: true }));
};
const starts = (...animations: Array<ReturnType<typeof animationOf>>) =>
	startsIn(document.createElement('i'), ...animations);

describe('what moves without end', () => {
	let hasFocus = true;
	let stop: () => void;
	let seen: (entries: { isIntersecting: boolean; target: Element }[]) => void;

	beforeEach(() => {
		vi.useFakeTimers();
		hasFocus = true;
		vi.spyOn(document, 'hasFocus').mockImplementation(() => hasFocus);
		vi.stubGlobal(
			'IntersectionObserver',
			class {
				constructor(told: typeof seen) {
					seen = told;
				}
				disconnect = vi.fn();
				observe = vi.fn();
				unobserve = vi.fn();
			},
		);
		stop = paceAnimations();
	});
	afterEach(() => {
		stop();
		paceSmooth('screen');
		vi.useRealTimers();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	// tests
	test('goes with the clock, and what ends is left alone', () => {
		const endless = animationOf(Infinity);
		const short = animationOf(1);

		starts(endless, short);
		vi.advanceTimersByTime(200);

		expect(endless.playState).toBe('paused');
		expect(endless.currentTime).toBeGreaterThan(150);
		expect(endless.currentTime).toBeLessThanOrEqual(200);
		expect(short).toMatchObject({ currentTime: 0, playState: 'running' });
	});

	const endlessOne = () => {
		const element = document.createElement('i');
		const animation = animationOf(Infinity);

		startsIn(element, animation);

		return { animation, element };
	};

	const countSteps = (animation: { currentTime: number | null }) => {
		const count = { steps: 0, time: 0 };

		Object.defineProperty(animation, 'currentTime', {
			get: () => count.time,
			set: (next: number) => {
				count.steps += 1;
				count.time = next;
			},
		});

		return count;
	};

	test.each(['steady', 'screen'] as const)(
		'as smooth as it was chosen, and as fast as time does (%s)',
		(pace) => {
			paceSmooth(pace);

			const count = countSteps(endlessOne().animation);

			vi.advanceTimersByTime(1000);
			expect(count.steps).toBeGreaterThan(55);
			expect(count.time).toBeGreaterThan(900);
			expect(count.time).toBeLessThanOrEqual(1000);
		},
	);

	test('another pace is taken at once, by what moves already', () => {
		const asked = vi.spyOn(globalThis, 'requestAnimationFrame');

		paceSmooth('steady');

		const count = countSteps(endlessOne().animation);

		vi.advanceTimersByTime(100);
		expect(asked).not.toHaveBeenCalled();

		paceSmooth('screen');
		vi.advanceTimersByTime(100);
		expect(asked).toHaveBeenCalled();
		expect(vi.getTimerCount()).toBe(1);
		expect(count.time).toBeLessThanOrEqual(200);
	});

	test('it stands still without the keyboard, and goes on after', () => {
		const { animation } = endlessOne();

		hasFocus = false;
		window.dispatchEvent(new Event('blur'));
		vi.advanceTimersByTime(500);
		expect(animation.currentTime).toBe(0);

		hasFocus = true;
		window.dispatchEvent(new Event('focus'));
		vi.advanceTimersByTime(100);
		expect(animation.currentTime).toBeGreaterThan(50);
		expect(animation.currentTime).toBeLessThanOrEqual(100);
	});

	test('and while it is out of sight', () => {
		const { animation, element } = endlessOne();

		seen([{ isIntersecting: false, target: element }]);
		vi.advanceTimersByTime(500);
		expect(animation.currentTime).toBe(0);
		// and its clock rests
		expect(vi.getTimerCount()).toBe(0);

		seen([{ isIntersecting: true, target: element }]);
		vi.advanceTimersByTime(100);
		expect(animation.currentTime).toBeGreaterThan(50);
	});

	test('the clock stops with the last of them', () => {
		const endless = animationOf(Infinity);

		starts(endless);
		endless.playState = 'idle';
		vi.advanceTimersByTime(100);

		expect(vi.getTimerCount()).toBe(0);
	});
});
