/** How long after a wheel or a key the screen still moves because of it, in milliseconds. */
const GESTURE = 350;

/** How many times in a row the end is tried for: a screen with no size never gets there. */
const TRIES = 4;

/** What is needed of a terminal to keep it at its end. */
export interface FollowedScreen {
	/** Whether it shows its last line. */
	isAtEnd: () => boolean;
	/** Whether what it holds scrolls: a program that draws the whole screen has no history. */
	isScrolling: () => boolean;
	/** Shows its last line, at once. */
	toEnd: () => void;
}

/** Where the person is in a terminal. */
export interface Away {
	/** Something was printed since they went up. */
	hasNews: boolean;
	/** They are reading over its last line. */
	isAway: boolean;
}

/**
 * Keeps a terminal at its end, unless it was the person who went up: a size that
 * changes, a history that is erased or a program that draws again do not leave it in the
 * middle of nowhere.
 *
 * Only the person takes it away from its end (`touch`, just before it moves). At
 * its end, however it got there, it is followed again.
 *
 * @param screen - the terminal
 * @param onAway - told when the person goes up, comes back, or misses something
 * @param now - the clock
 *
 * @returns what to tell it
 */
export const createFollow = (
	screen: FollowedScreen,
	onAway: (away: Away) => void = () => undefined,
	now: () => number = () => performance.now(),
) => {
	let isFollowing = true;
	let hasNews = false;
	let touched = -Infinity;
	let tries = 0;
	let told = false;
	let toldNews = false;

	const tell = () => {
		const isAway = !isFollowing && screen.isScrolling();

		if (isAway === told && hasNews === toldNews) return;

		told = isAway;
		toldNews = hasNews;
		onAway({ hasNews, isAway });
	};

	/** Looks at where it is: goes back to its end when nobody took it away from there. */
	const settle = () => {
		if (!screen.isScrolling()) return tell();

		if (screen.isAtEnd()) {
			isFollowing = true;
			hasNews = false;
			tries = 0;
		} else if (now() - touched < GESTURE) isFollowing = false;
		else if (isFollowing && tries < TRIES) {
			tries += 1;
			screen.toEnd();
		}

		tell();
	};

	return {
		settle,
		/** Goes to the end and stays there: the person asked for it, or wrote something. */
		follow: () => {
			isFollowing = true;
			hasNews = false;
			touched = -Infinity;
			tries = 0;
			if (screen.isScrolling() && !screen.isAtEnd()) screen.toEnd();
			tell();
		},
		get isFollowing() {
			return isFollowing;
		},
		/** Another size, or shown again: what could not be reached before may be now. */
		retry: () => {
			tries = 0;
			settle();
		},
		/** The person is moving it: a wheel, its bar, a key, a place that was looked for. */
		touch: () => {
			touched = now();
		},
		/** Its program printed something. */
		wrote: () => {
			tries = 0;
			settle();
			if (isFollowing || hasNews) return;

			hasNews = true;
			tell();
		},
	};
};

/** The keys that move a terminal over its history, with Shift. */
const MOVES = new Set(['ArrowDown', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp']);

/**
 * Whether a key moves a terminal over what scrolled away, instead of going to its program.
 *
 * @param event - the key
 *
 * @returns whether it does
 */
export const movesHistory = ({ key, shiftKey }: KeyboardEvent) =>
	shiftKey && MOVES.has(key);
