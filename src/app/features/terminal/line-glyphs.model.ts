/** A stroke of a glyph: where it is and how big, as CSS takes them. */
interface Stroke {
	position: string;
	size: string;
}

/** How thick a light line is, and a heavy one. */
const LIGHT = 'max(1px, 0.07em)';
const HEAVY = 'max(2px, 0.14em)';

/** The arms a box glyph has out of its middle: up, down, left, right. */
type Arm = 'd' | 'l' | 'r' | 'u';

const LIGHT_ARMS: Readonly<Record<string, string>> = {
	'─': 'lr',
	'│': 'ud',
	'┌': 'dr',
	'┐': 'dl',
	'└': 'ur',
	'┘': 'ul',
	'├': 'udr',
	'┤': 'udl',
	'┬': 'dlr',
	'┴': 'ulr',
	'┼': 'udlr',
};

const HEAVY_ARMS: Readonly<Record<string, string>> = {
	'━': 'lr',
	'┃': 'ud',
	'┏': 'dr',
	'┓': 'dl',
	'┗': 'ur',
	'┛': 'ul',
	'┣': 'udr',
	'┫': 'udl',
	'┳': 'dlr',
	'┻': 'ulr',
	'╋': 'udlr',
};

/** The blocks that fill their cell from the left, in eighths of its width. */
const LEFT_EIGHTHS: Readonly<Record<string, number>> = {
	'▏': 1,
	'▎': 2,
	'▍': 3,
	'▌': 4,
	'▋': 5,
	'▊': 6,
	'▉': 7,
	'█': 8,
};

const armStroke = (arm: Arm, thick: string): Stroke =>
	({
		d: { position: '50% 100%', size: `${thick} 50%` },
		l: { position: '0 50%', size: `50% ${thick}` },
		r: { position: '100% 50%', size: `50% ${thick}` },
		u: { position: '50% 0', size: `${thick} 50%` },
	})[arm];

const armsStrokes = (arms: string, thick: string): Stroke[] => {
	// a whole line is one stroke: two would show where they meet
	const whole = [
		arms.includes('ud') && { position: '50% 0', size: `${thick} 100%` },
		arms.includes('lr') && { position: '0 50%', size: `100% ${thick}` },
	].filter((stroke) => stroke !== false);
	const rest = arms.replace('ud', '').replace('lr', '');

	return [...whole, ...[...rest].map((arm) => armStroke(arm as Arm, thick))];
};

/** What is drawn here and not by the font: a run of the same line, or one glyph. */
export const LINE_GLYPHS = /─+|━+|█+|[│┃┌┏┐┓└┗┘┛├┣┤┫┬┳┴┻┼╋\u2589-\u258f]/gu;

/**
 * The background that draws a glyph of lines or a block from edge to edge of its cell. A
 * font draws them as tall as its letters: with room between the lines, each one is cut
 * from the one under it.
 *
 * @param glyph - the glyph, or a run of the same one that goes across
 *
 * @returns the `background` of its cell; nothing when it is not one of them
 */
export const glyphBackground = (glyph: string) => {
	const [one = ''] = glyph;
	const eighths = LEFT_EIGHTHS[one];
	const light = LIGHT_ARMS[one];
	const heavy = HEAVY_ARMS[one];
	const strokes =
		eighths === undefined
			? light === undefined
				? heavy === undefined
					? []
					: armsStrokes(heavy, HEAVY)
				: armsStrokes(light, LIGHT)
			: [{ position: '0 0', size: `${eighths * 12.5}% 100%` }];

	return strokes
		.map(
			({ position, size }) =>
				`linear-gradient(currentcolor, currentcolor) ${position} / ${size} no-repeat`,
		)
		.join(', ');
};
