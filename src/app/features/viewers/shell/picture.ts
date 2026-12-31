import { ipc } from '../../../ipc/ipc.ts';

/** How large a picture is, in the units of its drawing. */
export interface PictureSize {
	height: number;
	width: number;
}

// what the look of a shape is made of: a picture taken out of the app has no sheet of styles
const LOOK = [
	'fill',
	'fill-opacity',
	'stroke',
	'stroke-width',
	'stroke-dasharray',
	'stroke-linecap',
	'stroke-linejoin',
	'stroke-opacity',
	'opacity',
	'color',
	'background-color',
	'border-radius',
	'padding',
	'font-family',
	'font-size',
	'font-weight',
	'text-anchor',
	'dominant-baseline',
	'rx',
	'ry',
] as const;

/** How many pixels a picture has for each unit of its drawing. */
const DENSITY = 2;

/**
 * Writes on each shape of a copy of a drawing the look it has in the app, so the copy
 * keeps it where no sheet of styles goes with it.
 *
 * @param from - the drawing, as it is on show
 * @param to - its copy
 */
export const keepLook = (from: Element, to: Element) => {
	const shapes = [from, ...from.querySelectorAll('*')];
	const copies = [to, ...to.querySelectorAll('*')];

	for (const [index, shape] of shapes.entries()) {
		const target = copies[index];

		if (
			!(target instanceof SVGElement || target instanceof HTMLElement) ||
			shape instanceof SVGStyleElement
		)
			continue;

		const look = getComputedStyle(shape);

		for (const property of LOOK) {
			const value = look.getPropertyValue(property);

			if (value !== '') target.style.setProperty(property, value);
		}
	}
};

/**
 * A drawing of the app as an SVG that stands alone: with its look written on its shapes,
 * at the size it says it has.
 *
 * @param svg - the drawing, as it is on show
 *
 * @returns its text, and how large it is
 */
export const standalone = (svg: SVGSVGElement) => {
	const copy = svg.cloneNode(true) as SVGSVGElement;
	const box = svg.viewBox.baseVal;
	const bounds = svg.getBoundingClientRect();
	const size: PictureSize =
		box.width > 0 && box.height > 0
			? { height: box.height, width: box.width }
			: { height: bounds.height, width: bounds.width };

	keepLook(svg, copy);
	copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
	copy.setAttribute('width', String(size.width));
	copy.setAttribute('height', String(size.height));
	copy.style.removeProperty('max-width');

	return { size, text: new XMLSerializer().serializeToString(copy) };
};

/**
 * Draws the SVG of a picture as an image.
 *
 * @param picture - the SVG of the picture
 * @param size - how large it is
 *
 * @throws when the picture cannot be drawn
 * @returns the image, as PNG
 */
export const pngOf = async (picture: string, size: PictureSize) => {
	// as its own address, not a `blob:` one: a drawing with HTML in it would not be
	// let out of a canvas otherwise
	const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(picture)}`;
	const image = new Image();

	image.src = url;
	await image.decode();

	const canvas = document.createElement('canvas');

	canvas.width = Math.ceil(size.width * DENSITY);
	canvas.height = Math.ceil(size.height * DENSITY);
	canvas
		.getContext('2d')
		?.drawImage(image, 0, 0, canvas.width, canvas.height);

	return new Promise<Blob>((resolve, reject) =>
		canvas.toBlob(
			(blob) => (blob ? resolve(blob) : reject(new Error('no picture'))),
			'image/png',
		),
	);
};

/**
 * Leaves a picture in the clipboard, as an image.
 *
 * @param picture - the SVG of the picture
 * @param size - how large it is
 *
 * @throws when the picture cannot be drawn, or the clipboard does not take it
 */
export const copyPicture = async (picture: string, size: PictureSize) =>
	navigator.clipboard.write([
		new ClipboardItem({ 'image/png': await pngOf(picture, size) }),
	]);

/** How a picture is kept in a file. */
export type PictureKind = 'png' | 'svg';

const base64Of = async (blob: Blob) => {
	const bytes = new Uint8Array(await blob.arrayBuffer());
	let text = '';

	// a piece at a time: a call takes only so many arguments
	for (let at = 0; at < bytes.length; at += 0x8000)
		text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));

	return btoa(text);
};

/**
 * Writes a picture in the file the person says, with the dialog of the system.
 *
 * @param name - the name it is suggested, with no extension
 * @param kind - as an image, or as the drawing it is
 * @param picture - the SVG of the picture
 * @param size - how large it is
 *
 * @throws when the picture cannot be drawn or written
 * @returns whether it was written: the person may leave the dialog
 */
export const savePicture = async (
	name: string,
	kind: PictureKind,
	picture: string,
	size: PictureSize,
) =>
	ipc().pictureSave(
		name,
		kind,
		kind === 'svg' ? picture : await base64Of(await pngOf(picture, size)),
	);
