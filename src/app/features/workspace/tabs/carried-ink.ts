import { type CarriedTab } from '../../../ipc/ipc.model.ts';

/** A color as a number, `0xRRGGBB`; however the theme writes it. */
const numberOf = (color: string) => {
	const canvas = document.createElement('canvas');

	canvas.width = 1;
	canvas.height = 1;

	const context = canvas.getContext('2d', { willReadFrequently: true });

	if (!context) return 0;

	context.fillStyle = color;
	context.fillRect(0, 0, 1, 1);

	const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;

	return red * 0x1_00_00 + green * 0x1_00 + blue;
};

/**
 * The colors of a tab carried out of the window: there the core draws it, which
 * knows nothing of the theme.
 *
 * @param tab - the tab, in the bar
 *
 * @returns the colors
 */
export const inkOf = (tab: Element): CarriedTab['ink'] => {
	const look = getComputedStyle(tab);
	const of = (name: string) => numberOf(look.getPropertyValue(name).trim());

	return {
		accent: of(
			look.getPropertyValue('--tab-color').trim()
				? '--tab-color'
				: '--ui-color-control-checked',
		),
		background: of('--ui-color-card'),
		foreground: of('--ui-color-foreground'),
		line: of('--ui-color-line'),
	};
};
