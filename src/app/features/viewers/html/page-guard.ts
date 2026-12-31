/*
 * A page can take the keyboard by itself for some seconds after somebody presses in it,
 * and what they go on writing in a terminal would be told to it. Nothing says whether it
 * was them or the page: what is known is where their mouse is, and what they were doing.
 */

/** How long after a key somebody is still taken as writing, in ms. */
const WRITING = 700;
/** How long after the key that moves the keyboard on it may land in a frame, in ms. */
const MOVING = 400;
/** How long the times a frame took the keyboard are held against it, in ms. */
const HELD = 6000;
/** How many times it may: a page that puts it in its first field as it loads means well. */
const TIMES = 2;

interface Guarded {
	isOver: boolean;
	onInsist: () => void;
	taken: number[];
}

const frames = new WeakMap<Element, Guarded>();
let last: HTMLElement | null = null;
let isTouch = false;
let movedAt = -MOVING;
let wroteAt = -WRITING;
let isGuarding = false;

const isWritten = (element: HTMLElement | null) =>
	element?.isConnected === true &&
	(element.isContentEditable || element.matches('input, textarea'));

const giveBack = ({ timeStamp }: FocusEvent) => {
	const frame = document.activeElement;
	const guarded = frame && frames.get(frame);

	if (!guarded || isTouch || !isWritten(last)) return;
	if (timeStamp - movedAt < MOVING) return;
	if (guarded.isOver && timeStamp - wroteAt > WRITING) return;

	const mine = last;

	guarded.taken = [
		...guarded.taken.filter((at) => timeStamp - at < HELD),
		timeStamp,
	];
	if (guarded.taken.length > TIMES) guarded.onInsist();
	// what has the keyboard is settled once this is over
	setTimeout(() => mine?.focus({ preventScroll: true }));
};

const guard = () => {
	const options = { capture: true, passive: true };

	addEventListener(
		'focusin',
		({ target }) => {
			if (target instanceof HTMLElement && !frames.has(target))
				last = target;
		},
		options,
	);
	addEventListener(
		'pointerdown',
		({ pointerType }) => (isTouch = pointerType === 'touch'),
		options,
	);
	addEventListener(
		'keydown',
		({ isTrusted, key, timeStamp }) => {
			if (!isTrusted) return;
			if (key === 'Tab' || key === 'F6') movedAt = timeStamp;
			else wroteAt = timeStamp;
		},
		options,
	);
	addEventListener('blur', giveBack);
};

/**
 * Keeps a page from taking the keyboard while the person writes somewhere else: it goes
 * back to where they were.
 *
 * @param frame - the frame of the page
 * @param onInsist - what is done with one that goes on taking it
 */
export const guardKeyboard = (
	frame: HTMLIFrameElement,
	onInsist: () => void,
) => {
	const guarded: Guarded = { isOver: false, onInsist, taken: [] };

	if (!isGuarding) guard();

	isGuarding = true;
	frames.set(frame, guarded);
	frame.addEventListener('pointerenter', () => (guarded.isOver = true));
	frame.addEventListener('pointerleave', () => (guarded.isOver = false));
};
