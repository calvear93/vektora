import { type GraphRow } from './graph.model.ts';
import styles from './HistoryView.module.css';

/** The size of a lane of the graph, in pixels. */
const LANE = 14;

/** How many lanes are drawn: more would leave no room for what the commits say. */
const MOST_LANES = 12;

/** How many colours the lanes go through. */
const LANE_COLOURS = 6;

const laneX = (lane: number) => LANE / 2 + lane * LANE;

/** A line of the graph between two lanes: straight in a lane, a curve across. */
const line = (from: number, fromY: number, to: number, toY: number) => {
	const [x1, x2] = [laneX(from), laneX(to)];
	const middle = (fromY + toY) / 2;

	return x1 === x2
		? `M${x1} ${fromY}V${toY}`
		: `M${x1} ${fromY}C${x1} ${middle} ${x2} ${middle} ${x2} ${toY}`;
};

export interface LanesProps {
	/** The height of a row, in pixels. */
	height: number;
	row: GraphRow;
	width: number;
}

/**
 * The part of the graph beside a commit: its dot, and the lines that pass or meet.
 *
 * @param props - lanes props
 *
 * @returns the drawing of one row
 */
export const Lanes = ({ height, row, width }: LanesProps) => {
	const stroke = (lane: number) => `var(--lane-${lane % LANE_COLOURS})`;

	return (
		<svg
			aria-hidden
			className={styles.lanes}
			height={height}
			width={Math.min(width, MOST_LANES) * LANE}
		>
			{row.through.map((lane) => (
				<path
					d={line(lane, 0, lane, height)}
					key={`t${lane}`}
					stroke={stroke(lane)}
				/>
			))}
			{row.up.map((lane) => (
				<path
					d={line(lane, 0, row.column, height / 2)}
					key={`u${lane}`}
					stroke={stroke(lane)}
				/>
			))}
			{row.down.map((lane, index) => (
				<path
					d={line(row.column, height / 2, lane, height)}
					// a merge may send two lines to the same lane
					key={`d${lane}-${index}`}
					stroke={stroke(index === 0 ? row.column : lane)}
				/>
			))}
			<circle
				cx={laneX(row.column)}
				cy={height / 2}
				fill={stroke(row.column)}
				r={row.commit.parents.length > 1 ? 3 : 4}
			/>
		</svg>
	);
};
