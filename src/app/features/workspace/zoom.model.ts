/*
 * The zoom of what is worked on: the text of terminals and documents, apart from the
 * zoom of the interface around them.
 */

/** The smallest and the largest the content gets (1 = 100%), and a step of it. */
export const CONTENT_ZOOM = { max: 3, min: 0.5, step: 0.1 };

/**
 * How the content is drawn at 100%, in times the size the settings say: what a person
 * reads all day is a little larger than the interface around it.
 */
const CONTENT_BASE = 1.1;

/** The smallest and the largest the interface gets (1 = 100%), and a step of it. */
export const INTERFACE_ZOOM = { max: 2, min: 0.5, step: 0.1 };

/**
 * Keeps a zoom of the interface within what it stands, on a tenth.
 *
 * @param zoom - the zoom asked for (1 = 100%)
 *
 * @returns a zoom the app can wear
 */
export const clampZoom = (zoom: number) =>
	Number.isFinite(zoom)
		? Math.round(
				Math.min(
					INTERFACE_ZOOM.max,
					Math.max(INTERFACE_ZOOM.min, zoom),
				) * 10,
			) / 10
		: 1;

/**
 * Keeps a zoom of the content within what it can be, on a tenth.
 *
 * @param zoom - the zoom asked for (1 = 100%)
 *
 * @returns a zoom the content can have
 */
export const clampContentZoom = (zoom: number) =>
	Number.isFinite(zoom)
		? Math.round(
				Math.min(CONTENT_ZOOM.max, Math.max(CONTENT_ZOOM.min, zoom)) *
					10,
			) / 10
		: 1;

/**
 * The zoom one step away.
 *
 * @param zoom - the zoom now
 * @param direction - `1` for larger, `-1` for smaller
 *
 * @returns the next zoom
 */
export const stepContentZoom = (zoom: number, direction: -1 | 1) =>
	clampContentZoom(zoom + direction * CONTENT_ZOOM.step);

/**
 * How many times its size the content is drawn at.
 *
 * @param zoom - the zoom, as the person reads it (1 = 100%)
 *
 * @returns the scale
 */
export const contentScale = (zoom: number) =>
	Math.round(clampContentZoom(zoom) * CONTENT_BASE * 100) / 100;

/**
 * The size of the text of a terminal under a zoom: whole pixels, since a terminal
 * draws its cells on them.
 *
 * @param size - the size the settings ask for, in pixels
 * @param zoom - the zoom of the content
 *
 * @returns the size to draw at
 */
export const zoomedSize = (size: number, zoom: number) =>
	Math.max(6, Math.round(size * contentScale(zoom)));

/**
 * The settings of terminals as they are drawn under the zoom of the content.
 *
 * @param config - the settings: the ones of terminals, and the zoom of the window
 *
 * @returns the settings of terminals, with the size to draw at
 */
export const zoomedTerminal = <Terminal extends { fontSize: number }>(config: {
	terminal: Terminal;
	window: { contentZoom?: number };
}): Terminal => ({
	...config.terminal,
	fontSize: zoomedSize(
		config.terminal.fontSize,
		config.window.contentZoom ?? 1,
	),
});

/**
 * What a turn of the wheel asks of the zoom, when it is one: with Ctrl (or ⌘) held,
 * away from the person is larger.
 *
 * @param event - the wheel
 *
 * @returns the direction; nothing when the wheel only scrolls
 */
export const wheelZoom = (event: {
	ctrlKey: boolean;
	deltaY: number;
	metaKey: boolean;
}): -1 | 1 | undefined => {
	if (!(event.ctrlKey || event.metaKey) || event.deltaY === 0)
		return undefined;

	return event.deltaY < 0 ? 1 : -1;
};
