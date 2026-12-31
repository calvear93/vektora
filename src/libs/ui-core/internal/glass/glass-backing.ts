import { type RefObject, useLayoutEffect } from 'react';

/**
 * Glass over a page that lets the window through. A web view blurs what is under a
 * surface only where the page is solid: over a part that shows the material of the
 * window (mica, acrylic) the blur is not drawn at all, and what floats there is flat,
 * with everything under it sharp. So the page is given its own colour under each such
 * surface, and only there: the blur has a ground to work on, and around it the window
 * still shows.
 *
 * Off unless the page says which colour that is (`--ui-glass-backing` on the root): a
 * page that is solid needs none of this.
 */

/** The surfaces that are backed, with what stops watching each. */
const backed = new Map<HTMLElement, () => void>();
let frame = 0;

/** The animations whose end is waited for already. */
const awaited = new WeakSet<Animation>();

/** What puts a surface somewhere else, or lets what is under it through. */
const MOVES = [
	'opacity',
	'translate',
	'scale',
	'rotate',
	'transform',
	'left',
	'top',
	'width',
	'height',
];

/**
 * Whether an animation moves the surface or fades it. A bar of scroll that shows, or a
 * colour that changes under the pointer, does not: its ground stays.
 */
const isMove = ({ effect, playState }: Animation) =>
	playState === 'running' &&
	(!(effect instanceof KeyframeEffect) ||
		effect
			.getKeyframes()
			.some((keyframe) => MOVES.some((name) => name in keyframe)));

/** The colour of the page under the glass, as the browser computes it; none when off. */
const groundOf = (root: HTMLElement) => {
	if (!getComputedStyle(root).getPropertyValue('--ui-glass-backing').trim())
		return null;

	const probe = document.createElement('i');

	probe.style.cssText = 'display:none;color:var(--ui-glass-backing)';
	root.append(probe);

	const { color } = getComputedStyle(probe);

	probe.remove();

	return color;
};

/**
 * The patches of ground of some surfaces, as backgrounds of the root.
 *
 * @param boxes - where each surface is, and how round its corners are
 * @param ground - the colour of the page
 *
 * @returns the images, where they go and how large they are
 */
export const patchesOf = (
	boxes: readonly GlassBox[],
	ground: string,
): Patches => ({
	image: boxes
		.map(({ height, radius, width }) => {
			const round = Math.max(0, Math.min(radius, width / 2, height / 2));
			const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" rx="${round}" fill="${ground}"/></svg>`;

			return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
		})
		.join(', '),
	position: boxes.map(({ left, top }) => `${left}px ${top}px`).join(', '),
	size: boxes
		.map(({ height, width }) => `${width}px ${height}px`)
		.join(', '),
});

/** What of the root is written, and taken away with the last surface. */
const PROPERTIES = [
	'background-image',
	'background-position',
	'background-size',
	'background-repeat',
] as const;

/** How far inside the surface its ground ends: the corner of one is not quite a circle. */
const INSET = 1;

/**
 * Draws the ground under what is backed now, or takes it away.
 *
 * @returns the animations that kept a surface without its ground
 */
const draw = () => {
	const waited: Animation[] = [];
	const root = document.documentElement;
	const ground = backed.size > 0 ? groundOf(root) : null;
	const boxes: GlassBox[] = [];

	if (ground)
		for (const node of backed.keys()) {
			// the part of it that is glass, when it is not all of it: its own child, and
			// not the glass of something else it holds further in, as the tip of a button
			const glass =
				node.querySelector<HTMLElement>(':scope > [data-glass]') ?? node;
			const { height, left, top, width } = glass.getBoundingClientRect();
			const moving = node.getAnimations().filter(isMove);

			waited.push(...moving);

			// one that is on its way in or out is not where it will be: it has no ground
			// until it rests, or a rim of it would show around it
			if (
				width > 0 &&
				height > 0 &&
				!('leaving' in node.dataset) &&
				!node.closest('[data-leaving]') &&
				moving.length === 0
			)
				boxes.push({
					height: Math.round(height) - 2 * INSET,
					left: Math.round(left) + INSET,
					radius: Number.parseFloat(
						getComputedStyle(glass).borderTopLeftRadius,
					),
					top: Math.round(top) + INSET,
					width: Math.round(width) - 2 * INSET,
				});
		}

	if (boxes.length === 0 || !ground) {
		for (const property of PROPERTIES) root.style.removeProperty(property);

		return waited;
	}

	const { image, position, size } = patchesOf(boxes, ground);

	root.style.setProperty('background-image', image);
	root.style.setProperty('background-position', position);
	root.style.setProperty('background-size', size);
	root.style.setProperty('background-repeat', 'no-repeat');

	return waited;
};

const schedule = () => {
	frame ||= requestAnimationFrame(() => {
		frame = 0;

		// what still moves is looked at again when it rests. The end of an animation is
		// not always told to the page before the frame after it, so each is waited for
		for (const animation of draw())
			if (!awaited.has(animation)) {
				awaited.add(animation);
				void animation.finished.then(schedule, schedule);
			}
	});
};

/**
 * Gives a surface of glass a ground to blur, for as long as it is there.
 *
 * @param node - the surface, or what holds it and moves it (`data-glass` tells which
 * part of it is glass)
 *
 * @returns what takes its ground away
 */
export const backGlass = (node: HTMLElement) => {
	backed.get(node)?.();

	const moved = new MutationObserver(schedule);
	const sized = new ResizeObserver(schedule);
	const rested = () => schedule();

	// it is placed by its style, and leaves by an attribute
	moved.observe(node, {
		attributeFilter: ['style', 'data-leaving', 'data-side'],
		attributes: true,
	});
	sized.observe(node);
	node.addEventListener('animationend', rested);
	node.addEventListener('animationcancel', rested);
	window.addEventListener('resize', schedule);

	const drop = () => {
		if (backed.get(node) !== drop) return;

		backed.delete(node);
		moved.disconnect();
		sized.disconnect();
		node.removeEventListener('animationend', rested);
		node.removeEventListener('animationcancel', rested);
		window.removeEventListener('resize', schedule);
		schedule();
	};

	backed.set(node, drop);
	schedule();

	return drop;
};

/**
 * Backs the glass of an element while it is on show.
 *
 * @param ref - the surface, or what holds it
 * @param isOn - whether it is on show
 */
export const useGlassBacking = (
	ref: RefObject<HTMLElement | null>,
	isOn = true,
) => {
	useLayoutEffect(() => {
		const node = ref.current;

		if (!isOn || !node) return;

		return backGlass(node);
	}, [isOn, ref]);
};

/** Where a surface of glass is, in the window. */
export interface GlassBox {
	height: number;
	left: number;
	radius: number;
	top: number;
	width: number;
}

/** The backgrounds that put a ground under some surfaces. */
export interface Patches {
	image: string;
	position: string;
	size: string;
}
