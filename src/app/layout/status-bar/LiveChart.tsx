import { type PointerEvent, useState } from 'react';
import {
	chartPaths,
	type Point,
	pointAt,
	scaleTop,
} from './performance.model.ts';
import styles from './LiveChart.module.css';

/** The box it is drawn in: it is stretched to the room there is. */
const BOX = { height: 100, width: 600 };

export interface LiveChartProps {
	/** What it says when nothing is pointed at. */
	hint: string;
	/** What is measured. */
	label: string;
	/** The least its scale ends at. */
	least: number;
	/** What was measured, the oldest first. */
	points: readonly Point[];
	/** Tells how long ago a point was, from its milliseconds. */
	ago: (elapsed: number) => string;
	/** Writes a value as a person reads it. */
	format: (value: number) => string;
}

/**
 * Something measured over the last minutes, that goes on by itself: what it is now, and
 * the line it came by. The pointer reads any moment of it.
 *
 * @param props - live chart props
 *
 * @returns live chart
 */
export const LiveChart = ({
	ago,
	format,
	hint,
	label,
	least,
	points,
}: LiveChartProps) => {
	/** Where the pointer is, from 0 to 1: what is under it changes as time goes by. */
	const [pointed, setPointed] = useState<number>();
	const highest = Math.max(0, ...points.map(({ value }) => value));
	const top = scaleTop(highest, least);
	const { area, line } = chartPaths(points, top, BOX);
	const read = pointed === undefined ? undefined : pointAt(points, pointed);
	const now = points.at(-1)?.value;
	const said = now === undefined ? '–' : format(now);

	return (
		<figure className={styles.root}>
			<figcaption className={styles.head}>
				<span className={styles.label}>{label}</span>
				<strong className={styles.value}>
					{read ? format(read.point.value) : said}
				</strong>
				<span className={styles.hint}>
					{read ? ago(read.ago) : hint}
				</span>
			</figcaption>
			<div
				aria-label={`${label}: ${said}`}
				className={styles.plot}
				onPointerLeave={() => setPointed(undefined)}
				onPointerMove={(event: PointerEvent<HTMLElement>) => {
					const box = event.currentTarget.getBoundingClientRect();

					setPointed((event.clientX - box.left) / box.width);
				}}
				role='img'
			>
				<svg
					aria-hidden
					preserveAspectRatio='none'
					viewBox={`0 0 ${BOX.width} ${BOX.height}`}
				>
					<path className={styles.area} d={area} />
					<path className={styles.line} d={line} />
				</svg>
				<span className={styles.top}>{format(top)}</span>
				{read && (
					<>
						<span
							className={styles.cross}
							style={{ insetInlineStart: `${read.share * 100}%` }}
						/>
						<span
							className={styles.dot}
							style={{
								insetBlockEnd: `${Math.min(1, read.point.value / top) * 100}%`,
								insetInlineStart: `${read.share * 100}%`,
							}}
						/>
					</>
				)}
			</div>
		</figure>
	);
};
