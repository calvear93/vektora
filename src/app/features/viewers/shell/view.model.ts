/** A place, in pixels. */
export interface Point {
	x: number;
	y: number;
}

/** How large something is, in pixels. */
export interface Size {
	height: number;
	width: number;
}

/** From where something is looked at: how large it is drawn, and where its corner is. */
export interface View extends Point {
	scale: number;
}

/** The smallest and the largest scale a person can reach. */
export const MIN_SCALE = 0.05;
export const MAX_SCALE = 16;

/** How much one step of zoom changes the scale. */
export const ZOOM_STEP = 1.2;

/**
 * The view that shows all of something centred in its pane, with some room around it.
 *
 * @param own - the size of what is shown
 * @param pane - the size of the pane, zero while it is not known
 * @param limits - the room around it, and the largest it is drawn: as it is by default
 * @param limits.margin - the room around it, in pixels
 * @param limits.most - the largest scale
 *
 * @returns the view
 */
export const fitView = (
	own: Size,
	pane: Size,
	{ margin = 0, most = 1 }: { margin?: number; most?: number } = {},
): View => {
	if (
		pane.width <= 0 ||
		pane.height <= 0 ||
		own.width <= 0 ||
		own.height <= 0
	)
		return { scale: 1, x: 0, y: 0 };

	const scale = Math.max(
		MIN_SCALE,
		Math.min(
			most,
			Math.max(pane.width - 2 * margin, 1) / own.width,
			Math.max(pane.height - 2 * margin, 1) / own.height,
		),
	);

	return {
		scale,
		x: (pane.width - own.width * scale) / 2,
		y: (pane.height - own.height * scale) / 2,
	};
};

/**
 * Zooms a view, keeping still the point of the pane the zoom is made around.
 *
 * @param view - the view so far
 * @param factor - what the scale is multiplied by
 * @param around - the point of the pane that stays where it is
 *
 * @returns the zoomed view, its scale kept within what can be reached
 */
export const zoomView = (view: View, factor: number, around: Point): View => {
	const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, view.scale * factor));
	const ratio = scale / view.scale;

	return {
		scale,
		x: around.x - (around.x - view.x) * ratio,
		y: around.y - (around.y - view.y) * ratio,
	};
};
