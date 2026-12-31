import { copyOf } from './drag-ghost.ts';
import styles from './drag-ghost.module.css';
import { isStill } from './drag-press.ts';

/** How long what leaves takes to fade, with all the others still, in milliseconds. */
export const FADE = 110;

/** How long the others take to close the gap it leaves. */
export const CLOSE_UP = 140;

/** What says an element drags the window. */
const DRAGS_WINDOW = 'data-tauri-drag-region';

/** How many gaps are closing in each list. */
const closing = new WeakMap<HTMLElement, number>();

/**
 * Has nothing of a list lit or pressed while a gap closes in it: what comes under the
 * pointer is not what was aimed at. A list that drags the window by what is empty of it
 * does not meanwhile, or two quick presses on a button would maximize it.
 *
 * @param list - the list
 *
 * @returns what ends it; the list is as it was once every gap is closed
 */
export const holdStill = (list: HTMLElement) => {
	const isHandle =
		list.hasAttribute(DRAGS_WINDOW) || list.dataset.settling === 'handle';

	closing.set(list, (closing.get(list) ?? 0) + 1);
	list.dataset.settling = isHandle ? 'handle' : '';
	list.removeAttribute(DRAGS_WINDOW);

	return () => {
		const others = closing.get(list)! - 1;

		closing.set(list, others);
		if (others > 0) return;

		delete list.dataset.settling;
		if (isHandle) list.setAttribute(DRAGS_WINDOW, 'true');
	};
};

/** What was in a list before it left it. */
export interface Left {
	/** The element, already off the page. */
	element: HTMLElement;
	/** How tall it was. */
	height: number;
	/** What held it, still on the page. */
	parent: HTMLElement;
	/** What came after it, if anything did. */
	next?: Element | null;
}

/**
 * How wide an element asks to be. Along a bar what is in it shrinks when it does not
 * fit: what goes on shrinking as before starts from that, and not from what it has.
 *
 * @param element - the element, on the page
 *
 * @returns its width, as it is written
 */
const askedWidth = (element: HTMLElement) => {
	const asked = element.computedStyleMap?.().get('inline-size')?.toString();

	if (asked && asked !== 'auto') return asked;

	const { flex, inlineSize } = element.style;

	element.style.flex = 'none';
	element.style.inlineSize = 'max-content';

	const width = element.offsetWidth;

	element.style.flex = flex;
	element.style.inlineSize = inlineSize;

	return `${width}px`;
};

/**
 * Has what left a list be seen leaving it: a copy of it holds its place while it
 * fades, with the others still, and only then the gap closes. The copy is of nobody:
 * it takes no pointer, and who listens to the screen is not told of it.
 *
 * @param left - what left
 * @param axis - the direction the list is laid out in
 * @param onGone - called once its place is closed
 */
export const seeLeave = (
	{ element, height, next, parent }: Left,
	axis: 'x' | 'y',
	onGone: () => void,
) => {
	const copy = copyOf(element);
	const leave = () => {
		copy.remove();
		onGone();
	};

	copy.classList.add(styles.leaving);
	copy.ariaHidden = 'true';
	copy.inert = true;
	parent.insertBefore(copy, next ?? null);

	if (typeof copy.animate !== 'function') return leave();

	const isStillAsked = isStill();
	const total = isStillAsked ? FADE : FADE + CLOSE_UP;
	const faded = FADE / total;
	const fade = copy.animate(
		[
			{ opacity: 1, transform: 'none' },
			{
				offset: faded,
				opacity: 0,
				transform: isStillAsked ? 'none' : 'scale(0.82)',
			},
			{ opacity: 0, transform: 'none' },
		],
		{ duration: total },
	);

	fade.addEventListener('finish', leave);
	fade.addEventListener('cancel', leave);
	// asked for less motion, nothing travels: its place is just gone
	if (isStillAsked) return;

	const look = getComputedStyle(copy);
	const around = getComputedStyle(parent);
	const px = (value: string) => Number.parseFloat(value) || 0;
	const isAcross = axis === 'x';
	const gap = px(isAcross ? around.columnGap : around.rowGap);
	const along = isAcross ? 'Inline' : 'Block';
	const [size, least, before, after, start, end] = [
		`${along.toLowerCase()}Size`,
		`min${along}Size`,
		`margin${along}Start`,
		`margin${along}End`,
		`padding${along}Start`,
		`padding${along}End`,
	] as const;
	const own = look as unknown as Record<string, string>;
	const asked = isAcross ? askedWidth(copy) : `${height}px`;
	/** Closes from what it is to nothing, once it has faded. */
	const closeUp = (target: HTMLElement, from: Keyframe, to: Keyframe): void =>
		void target.animate(
			[
				{ ...from },
				{
					...from,
					easing: 'cubic-bezier(0.3, 0, 0.2, 1)',
					offset: faded,
				},
				{ ...to },
			],
			{ duration: total },
		);

	closeUp(
		copy,
		{
			[after]: own[after],
			[before]: own[before],
			[end]: own[end],
			[least]: own[least],
			[size]: asked,
			[start]: own[start],
		},
		{
			[after]: `${-gap}px`,
			[before]: '0px',
			[end]: '0px',
			[least]: '0px',
			[size]: '0px',
			[start]: '0px',
		},
	);

	// a group asks for the room of the tabs it has: of the one that leaves too
	if (isAcross && px(around.minInlineSize) > 0)
		closeUp(
			parent,
			{
				minInlineSize: `${px(around.minInlineSize) + px(own[least]) + gap}px`,
			},
			{ minInlineSize: around.minInlineSize },
		);
};

/**
 * Marks for a moment where the person is left once something closed.
 *
 * @param element - what is current now
 */
export const flashCurrent = (element: Element | null) => {
	if (!element || typeof element.animate !== 'function') return;

	const ring = (share: number) =>
		`0 0 0 3px color-mix(in srgb, var(--tab-color, var(--ui-color-control-checked)) ${share}%, transparent)`;

	element.animate(
		[
			{ boxShadow: ring(0) },
			{ boxShadow: ring(55) },
			{ boxShadow: ring(0) },
		],
		{ delay: isStill() ? 0 : FADE, duration: 420, easing: 'ease-out' },
	);
};
