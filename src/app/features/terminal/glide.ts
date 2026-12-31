import { isStill } from '../drag/drag-press.ts';

/** What the settings may say of how a turn of the wheel moves things. */
export const SMOOTH_SCROLLS = ['system', 'on', 'off'] as const;

export type SmoothScroll = (typeof SMOOTH_SCROLLS)[number];

/** How long a terminal takes to get where the wheel sends it, in milliseconds. */
const GLIDE = 120;

/**
 * What the settings say, for anything they hold.
 *
 * @param value - what they hold
 *
 * @returns one of the choices; the one of the system for anything else
 */
export const readSmoothScroll = (value: unknown): SmoothScroll =>
	SMOOTH_SCROLLS.find((known) => known === value) ?? 'system';

/**
 * How long a terminal glides after a turn of the wheel, from the settings, which the page
 * wears (`data-smooth-scroll`). Who asked for less motion is given none.
 *
 * @returns the time, in milliseconds; 0 to go at once
 */
export const glideNow = () => {
	const asked = readSmoothScroll(
		document.documentElement.dataset.smoothScroll,
	);

	if (asked === 'off' || isStill()) return 0;
	if (asked === 'on') return GLIDE;

	return matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : GLIDE;
};
