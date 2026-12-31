import styles from './AgentAvatar.module.css';

/** The class of each mark of a drawing made of squares; any other mark is left empty. */
const INKS = {
	'#': styles.fill,
	'-': styles.shade,
	o: styles.screen,
	w: styles.white,
} as const;

/** The side of a square, in the box of 64. */
const SQUARE = 4;

/**
 * A drawing made of squares, as an old game draws: one path for each colour, whose runs
 * overlap a little so no line shows between them.
 *
 * @param rows - its rows, a mark for each square
 *
 * @returns the drawing
 */
export const pixels = (rows: readonly string[]) =>
	Object.entries(INKS).map(([mark, className]) => (
		<path
			className={className}
			d={rows
				.flatMap((row, y) =>
					[...row.matchAll(new RegExp(`${mark}+`, 'gu'))].map(
						({ 0: run, index }) =>
							`M${6 + index * SQUARE} ${8 + y * SQUARE}h${run.length * SQUARE + 0.1}v${SQUARE + 0.1}h-${run.length * SQUARE + 0.1}z`,
					),
				)
				.join('')}
			key={mark}
		/>
	));
