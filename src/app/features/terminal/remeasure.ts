import { type Terminal } from '@xterm/xterm';

/** What of xterm is reached into: the one that draws it, which no API gives. */
interface Drawn {
	_core?: {
		_renderService?: {
			_renderer?: { value?: { handleCharSizeChanged?: () => void } };
		};
	};
}

/**
 * Has a terminal measure its letters again, and draw itself with what it finds.
 *
 * Drawn as text, a terminal sets each letter apart by what its cell is wider than it,
 * and keeps how wide each one is. Measured while it is not on the page (its tab is away,
 * and its font or its size changes), every letter is no wide at all: back on show, they
 * stand a whole cell apart, until something makes it measure again. So it is told to
 * when it comes back.
 *
 * @param terminal - the terminal, on the page and with a size
 */
export const remeasureLetters = (terminal: Terminal) => {
	const renderer = (terminal as unknown as Drawn)._core?._renderService
		?._renderer?.value;

	if (!renderer?.handleCharSizeChanged) return;

	renderer.handleCharSizeChanged();
	terminal.refresh(0, terminal.rows - 1);
};
