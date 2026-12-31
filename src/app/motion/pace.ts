/**
 * How often what moves without end does, in milliseconds, when it is not at every frame
 * of the screen: sixty times a second. It has a clock then, as a page that asks for each
 * frame has them all made, up to 165 a second, also the ones where nothing moves.
 */
export const SMOOTH = 16;

/** Longer than this, the page was not being drawn: it goes on from where it was. */
const LOST = 250;

/** Whether an animation goes on for as long as its element is there. */
const isEndless = (animation: Animation) =>
	animation.effect?.getTiming().iterations === Infinity;

/** What is looked at to know whether an animation is on show: the drawing it is of. */
const rootOf = (animation: Animation) => {
	const target = (animation.effect as KeyframeEffect | null)?.target;

	return target instanceof Element ? (target.closest('svg') ?? target) : null;
};

const advance = (animation: Animation, by: number) => {
	animation.currentTime = Number(animation.currentTime ?? 0) + by;
};

/** At every frame of the screen, or sixty times a second. */
export type SmoothPace = 'screen' | 'steady';

let chosen: SmoothPace = 'screen';
/** Has what moves take the pace that was chosen. */
let takePace: (() => void) | undefined;

/**
 * Chooses how often what moves without end does.
 *
 * @param pace - at every frame of the screen, or sixty times a second
 */
export const paceSmooth = (pace: SmoothPace) => {
	if (pace === chosen) return;

	chosen = pace;
	takePace?.();
};

/**
 * Moves what has no end with a clock of its own while it is on show: the avatars, the
 * signs of the tabs, what loads. What ends, as a menu that opens, is left to the page.
 *
 * All of them stand still while the window has not the keyboard, which left to the page
 * they would not: what they say is told by their shape too.
 *
 * @returns what ends it, and leaves them to the page again
 */
export const paceAnimations = () => {
	const moving = new Map<Animation, Element>();
	const outOfSight = new Set<Element>();
	let timer: ReturnType<typeof setInterval> | undefined;
	let frame: number | undefined;
	let last = 0;

	const still = () => {
		clearInterval(timer);
		timer = undefined;
		if (frame !== undefined) cancelAnimationFrame(frame);
		frame = undefined;
	};
	const isSeen = () =>
		moving.values().some((element) => !outOfSight.has(element));
	const step = () => {
		const now = performance.now();
		const since = now - last;

		last = now;
		for (const [animation, root] of moving)
			if (animation.playState === 'idle') moving.delete(animation);
			else if (!outOfSight.has(root))
				advance(animation, since > LOST ? SMOOTH : since);
		if (!isSeen()) still();
	};
	const onFrame = () => {
		frame = requestAnimationFrame(onFrame);
		// it may be the last one: then the next is taken back
		step();
	};
	const go = () => {
		if (!document.hasFocus()) return;
		if (timer === undefined && frame === undefined && isSeen()) {
			last = performance.now();
			if (chosen === 'steady') timer = setInterval(step, SMOOTH);
			else frame = requestAnimationFrame(onFrame);
		}
	};
	const sight = new IntersectionObserver((entries) => {
		for (const { isIntersecting, target } of entries)
			if (isIntersecting) outOfSight.delete(target);
			else if (target.isConnected) outOfSight.add(target);
			else {
				outOfSight.delete(target);
				sight.unobserve(target);
			}
		go();
	});
	const onStart = ({ target }: AnimationEvent) => {
		if (!(target instanceof Element)) return;

		// those that ended while the clock stood still
		for (const animation of moving.keys())
			if (animation.playState === 'idle') moving.delete(animation);

		for (const animation of target.getAnimations({ subtree: true })) {
			if (moving.has(animation) || !isEndless(animation)) continue;

			const root = rootOf(animation);

			if (!root) continue;

			animation.pause();
			moving.set(animation, root);
			sight.observe(root);
		}
		go();
	};

	document.addEventListener('animationstart', onStart);
	window.addEventListener('focus', go);
	window.addEventListener('blur', still);
	takePace = () => {
		still();
		go();
	};

	return () => {
		still();
		takePace = undefined;
		sight.disconnect();
		document.removeEventListener('animationstart', onStart);
		window.removeEventListener('focus', go);
		window.removeEventListener('blur', still);
		for (const animation of moving.keys())
			if (animation.playState === 'paused') animation.play();
		moving.clear();
	};
};
