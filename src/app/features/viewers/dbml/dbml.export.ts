import { keepLook } from '../shell/picture.ts';

export { copyPicture, type PictureKind } from '../shell/picture.ts';

/** What of a diagram a picture is made of: where it begins and how large it is. */
interface Bounds {
	height: number;
	width: number;
	x: number;
	y: number;
}

/**
 * The drawing of a diagram as an SVG that stands alone: all of it, at its own size, with
 * the look each shape has here written on the shape.
 *
 * @param svg - the drawing, as it is on show
 * @param bounds - what the whole diagram takes
 *
 * @returns the text of the SVG
 */
export const pictureOf = (svg: SVGSVGElement, bounds: Bounds) => {
	const copy = svg.cloneNode(true) as SVGSVGElement;

	keepLook(svg, copy);

	for (const shape of copy.querySelectorAll('*')) {
		shape.removeAttribute('class');
		if (shape instanceof SVGElement)
			shape.style.removeProperty('transition');
	}

	// what folds a table is of the app, not of the picture
	for (const tool of copy.querySelectorAll('[data-fold], [data-tool]'))
		tool.remove();

	// the whole of it, wherever it was being looked at from
	for (const moved of copy.querySelectorAll(':scope > g, [data-origin]'))
		moved.removeAttribute('transform');

	copy.removeAttribute('class');
	copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
	copy.setAttribute(
		'viewBox',
		`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`,
	);
	copy.setAttribute('width', String(bounds.width));
	copy.setAttribute('height', String(bounds.height));
	copy.style.background = getComputedStyle(svg.parentElement ?? svg)
		.getPropertyValue('--app-desk')
		.trim();

	return new XMLSerializer().serializeToString(copy);
};
