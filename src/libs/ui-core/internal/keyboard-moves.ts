/** How long after a key that moves the focus a focus is taken as its doing, in ms. */
const MOVED_FOR = 250;

/** When the keyboard last moved through the page. */
let movedAt = Number.NEGATIVE_INFINITY;

if (typeof document !== 'undefined')
	document.addEventListener(
		'keydown',
		({ key }) => {
			if (key === 'Tab' || /^(?:Arrow|End|Home|Page)/u.test(key))
				movedAt = performance.now();
		},
		{ capture: true },
	);

/**
 * Whether a focus that just came is the person's, going through the page with the
 * keyboard. A menu or a dialog that closes gives the focus back to what opened it: nobody
 * asked for what a control shows on focus then, and it would stay in sight.
 *
 * @returns whether the keyboard brought it
 */
export const isKeyboardMove = () => performance.now() - movedAt < MOVED_FOR;
