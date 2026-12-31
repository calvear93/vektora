import { isStill } from './drag-press.ts';
import styles from './drag-ghost.module.css';

/** A point of the window. */
export interface Point {
	x: number;
	y: number;
}

/** How much larger what is lifted is drawn. */
const LIFT = 1.03;

/** How long it takes to land, in milliseconds. */
const LANDING = 180;

/** How near the edges of the window it gets. */
const EDGE = 4;

/** What finds an element in the page: a copy that had it would be found instead. */
const HANDLES = [
	'data-flow-step',
	'data-group-id',
	'data-group-section',
	'data-pane-frame',
	'data-slide-id',
	'data-sort-handle',
	'data-sort-id',
	'data-tab-id',
	'role',
];

export interface GhostOptions {
	/** What the copy goes without: the buttons of a bar. */
	leaveOut?: string;
	/** The widest it is drawn; as wide as the element when not given. */
	maxWidth?: number;
}

/** What follows the pointer while an element is dragged. */
export interface Ghost {
	/** Where its corner is, were it not kept inside the window. */
	at: (point: Point) => Point;
	/** Hides it, while something else is seen in its place; or shows it again. */
	hide: (isHidden: boolean) => void;
	/**
	 * Has it slide to where the element is now, and leave.
	 *
	 * @param target - where; it leaves at once with none
	 * @param onLanded - called once it is gone
	 */
	land: (
		target:
			| null
			| undefined
			| { getBoundingClientRect: () => { left: number; top: number } },
		onLanded?: () => void,
	) => void;
	/** Has it follow the pointer. */
	move: (point: Point) => void;
}

/**
 * A copy of an element that nothing in the page finds in its place.
 *
 * @param source - the element
 * @param leaveOut - what the copy goes without
 *
 * @returns the copy
 */
export const copyOf = (source: HTMLElement, leaveOut?: string) => {
	const copy = source.cloneNode(true) as HTMLElement;

	for (const element of copy.querySelectorAll('[popover]')) element.remove();
	if (leaveOut)
		for (const element of copy.querySelectorAll(leaveOut)) element.remove();
	for (const element of [copy, ...copy.querySelectorAll('*')])
		for (const name of HANDLES) element.removeAttribute(name);
	return copy;
};

/**
 * Lifts a copy of an element off the page: it follows the pointer from where the
 * element was taken. It goes in the body, since a bar cuts what leaves it.
 *
 * @param source - the element
 * @param from - where it was pressed
 * @param options - what the copy goes without, and how wide it may be
 *
 * @returns the copy
 */
export const liftGhost = (
	source: HTMLElement,
	from: Point,
	{ leaveOut, maxWidth = Infinity }: GhostOptions = {},
): Ghost => {
	const box = source.getBoundingClientRect();
	const width = Math.min(box.width, maxWidth);
	const look = getComputedStyle(source);
	const ghost = document.createElement('div');
	// a narrower copy is still under the pointer
	const grip = {
		x: Math.min(from.x - box.left, width - EDGE * 2),
		y: from.y - box.top,
	};
	let shown: Point = { x: box.left, y: box.top };

	ghost.className = styles.ghost;
	ghost.dataset.ghost = '';
	ghost.ariaHidden = 'true';
	ghost.inert = true;
	// what its styles read of the elements around it
	if (source.closest('[data-narrow]')) ghost.dataset.narrow = '';
	ghost.style.setProperty(
		'--tab-color',
		look.getPropertyValue('--tab-color'),
	);
	ghost.style.color = look.color;
	ghost.style.borderRadius = look.borderRadius;
	ghost.style.width = `${width}px`;
	ghost.style.height = `${box.height}px`;

	const copy = copyOf(source, leaveOut);

	copy.classList.add(styles.copy);
	ghost.append(copy);

	const place = ({ x, y }: Point, scale: number) =>
		`translate3d(${x}px, ${y}px, 0) scale(${scale})`;
	const within = (value: number, size: number, room: number) =>
		Math.max(EDGE, Math.min(value, room - size - EDGE));
	const at = ({ x, y }: Point) => ({ x: x - grip.x, y: y - grip.y });
	const move = (point: Point) => {
		const corner = at(point);

		// nothing is drawn outside the window: there it waits at its edge
		shown = {
			x: within(corner.x, width, window.innerWidth),
			y: within(corner.y, box.height, window.innerHeight),
		};
		ghost.style.transform = place(shown, LIFT);
	};

	document.body.append(ghost);
	// over all of the page, the dialog it may be taken from included
	ghost.popover = 'manual';
	ghost.showPopover?.();
	move(from);

	return {
		at,
		hide: (isHidden) => {
			ghost.style.visibility = isHidden ? 'hidden' : '';
		},
		move,
		land: (target, onLanded) => {
			const leave = () => {
				ghost.remove();
				onLanded?.();
			};
			const goal = target?.getBoundingClientRect();

			if (!goal || isStill() || typeof ghost.animate !== 'function')
				return leave();

			const landing = ghost.animate(
				[
					{ transform: place(shown, LIFT) },
					{ transform: place({ x: goal.left, y: goal.top }, 1) },
				],
				{ duration: LANDING, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
			);

			landing.addEventListener('finish', leave);
			landing.addEventListener('cancel', leave);
		},
	};
};

/**
 * Has a copy of a card go to where what it stood for lands, and fade there.
 *
 * @param card - the card that followed the pointer
 * @param goal - where it goes
 */
export const flyTo = (
	card: HTMLElement | null,
	goal: Pick<DOMRect, 'height' | 'left' | 'top' | 'width'>,
) => {
	if (!card || isStill() || typeof card.animate !== 'function') return;

	const box = card.getBoundingClientRect();
	const copy = copyOf(card);

	copy.classList.add(styles.flying);
	copy.ariaHidden = 'true';
	copy.style.left = `${box.left}px`;
	copy.style.top = `${box.top}px`;
	copy.style.width = `${box.width}px`;
	document.body.append(copy);

	const x = goal.left + goal.width / 2 - box.left - box.width / 2;
	const y = goal.top + goal.height / 2 - box.top - box.height / 2;
	const flight = copy.animate(
		[
			{ opacity: 1, transform: 'none' },
			{ opacity: 0, transform: `translate(${x}px, ${y}px)` },
		],
		{ duration: LANDING, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
	);

	for (const type of ['finish', 'cancel'] as const)
		flight.addEventListener(type, () => copy.remove());
};
