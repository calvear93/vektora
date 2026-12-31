import { type IconName, ICONS } from './icon.registry.ts';

const SVG = 'http://www.w3.org/2000/svg';

/**
 * An icon as an element of the page, for what is drawn without React (a widget of an
 * editor). It decorates: what holds it says what it is.
 *
 * @param name - the icon
 * @param size - its side, in pixels
 *
 * @returns the element
 */
export const iconElement = (name: IconName, size = 14): SVGSVGElement => {
	const icon = document.createElementNS(SVG, 'svg');

	for (const [attribute, value] of Object.entries({
		'aria-hidden': 'true',
		'data-icon': name,
		fill: 'none',
		focusable: 'false',
		height: String(size),
		stroke: 'currentColor',
		'stroke-linecap': 'round',
		'stroke-linejoin': 'round',
		'stroke-width': '2',
		viewBox: '0 0 24 24',
		width: String(size),
	}))
		icon.setAttribute(attribute, value);

	for (const [tag, attributes] of ICONS[name]) {
		const shape = document.createElementNS(SVG, tag);

		for (const [attribute, value] of Object.entries(attributes))
			shape.setAttribute(attribute, value);
		icon.append(shape);
	}

	return icon;
};
