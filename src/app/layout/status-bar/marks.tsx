import { type Point, chartPaths, scaleTop } from './performance.model.ts';
import styles from './StatusBar.module.css';

/** The box a small line is drawn in, in pixels. */
const LINE = { height: 14, span: 40_000, width: 44 };

/**
 * How full something is, as a ring that closes. What stands beside it says the figure.
 *
 * @param props - ring props
 * @param props.percent - how full, from 0 to 100
 *
 * @returns ring
 */
export const Ring = ({ percent }: { percent: number }) => (
	<svg aria-hidden className={styles.ring} viewBox='0 0 16 16'>
		<circle cx='8' cy='8' pathLength='100' r='6.25' />
		<circle
			cx='8'
			cy='8'
			data-full
			pathLength='100'
			r='6.25'
			strokeDasharray={`${Math.min(100, Math.max(0, percent))} 100`}
		/>
	</svg>
);

/**
 * The last moments of something measured, as small as a word. What stands beside it
 * says the figure.
 *
 * @param props - spark props
 * @param props.least - the least its scale ends at
 * @param props.points - what was measured, the oldest first
 *
 * @returns spark
 */
export const Spark = ({
	least,
	points,
}: {
	least: number;
	points: readonly Point[];
}) => {
	const from = (points.at(-1)?.at ?? 0) - LINE.span;
	const recent = points.filter(({ at }) => at >= from);
	const top = scaleTop(
		Math.max(0, ...recent.map(({ value }) => value)),
		least,
	);
	const { area, line } = chartPaths(recent, top, LINE);

	return (
		<svg
			aria-hidden
			className={styles.spark}
			viewBox={`0 0 ${LINE.width} ${LINE.height}`}
		>
			<path d={area} data-area />
			<path d={line} />
		</svg>
	);
};
