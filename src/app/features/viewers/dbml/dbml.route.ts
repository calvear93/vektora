import { type Point } from '../shell/view.model.ts';

/** What a line goes around: a box of the diagram. */
export interface RouteBox extends Point {
	height: number;
	width: number;
}

/** An end of a line: where it leaves its box, and by which edge (1 the right, -1 the left). */
export interface RouteEnd extends Point {
	side: -1 | 1;
}

/** A vertical stretch another line has taken, and what that line goes to. */
interface Taken {
	bottom: number;
	key: string;
	top: number;
	x: number;
}

/** How far a line goes straight before it may turn: past the foot and its ring. */
const STUB = 24;

/** The room a line leaves to the boxes it passes. */
const AIR = 8;

/** How far one line goes from another that runs beside it. */
const LANE = 8;

/** How many lanes are tried at each side of a place. */
const LANES = 6;

/** How round a corner is. */
const CORNER = 8;

/** What a turn costs, as if it were so much longer. */
const TURN = 24;

/** What running over another line costs, for each time. */
const OVER = 90;

const round = (value: number) => Math.round(value * 100) / 100;

const lengthOf = (points: readonly Point[]) => {
	let length = 0;

	for (const [index, { x, y }] of points.entries()) {
		const before = points[index - 1];

		if (before) length += Math.abs(x - before.x) + Math.abs(y - before.y);
	}

	return length;
};

// whether a stretch goes over a box, or closer to it than the air it leaves; one that
// ends at the edge of a box only touches it
const isOver = (a: Point, b: Point, box: RouteBox) => {
	const air = a.x === b.x ? AIR : AIR / 2;
	const isEnd = [a, b].some(
		({ x, y }) =>
			(x === box.x || x === box.x + box.width) &&
			y > box.y &&
			y < box.y + box.height,
	);
	const by = isEnd ? -0.5 : air;

	return (
		Math.max(a.x, b.x) > box.x - by &&
		Math.min(a.x, b.x) < box.x + box.width + by &&
		Math.max(a.y, b.y) > box.y - by &&
		Math.min(a.y, b.y) < box.y + box.height + by
	);
};

const isClear = (points: readonly Point[], boxes: readonly RouteBox[]) =>
	points.every((point, index) => {
		const before = points[index - 1];

		return !before || boxes.every((box) => !isOver(before, point, box));
	});

/**
 * Writes a line of straight stretches as the `d` of a path, its corners rounded.
 *
 * @param points - where it goes through, each in line with the one before
 *
 * @returns the path
 */
export const roundedPath = (points: readonly Point[]) => {
	// a place in the middle of a straight stretch is no corner
	const turns = points.filter((point, index) => {
		const before = points[index - 1];
		const after = points[index + 1];

		return (
			!before ||
			!after ||
			!(
				(before.x === point.x && point.x === after.x) ||
				(before.y === point.y && point.y === after.y)
			)
		);
	});
	const parts: string[] = [];

	for (const [index, point] of turns.entries()) {
		const before = turns[index - 1];
		const after = turns[index + 1];

		if (!before) {
			parts.push(`M ${round(point.x)} ${round(point.y)}`);
			continue;
		}

		if (!after) {
			parts.push(`L ${round(point.x)} ${round(point.y)}`);
			continue;
		}

		const radius = Math.min(
			CORNER,
			lengthOf([before, point]) / 2,
			lengthOf([point, after]) / 2,
		);
		const towards = (to: Point) => ({
			x: round(point.x + Math.sign(to.x - point.x) * radius),
			y: round(point.y + Math.sign(to.y - point.y) * radius),
		});
		const start = towards(before);
		const end = towards(after);

		parts.push(
			`L ${start.x} ${start.y} Q ${round(point.x)} ${round(point.y)} ${end.x} ${end.y}`,
		);
	}

	return parts.join(' ');
};

/** The place itself first, then the lanes beside it, the closest ones first. */
const lanesAt = (x: number) => [
	x,
	...Array.from({ length: LANES }, (_, index) => index + 1).flatMap(
		(step) => [x + step * LANE, x - step * LANE],
	),
];

/**
 * Finds the way of the lines of a diagram, one after the other: straight stretches that
 * go around the boxes, with as few turns as they can, and beside the lines that are there
 * already instead of over them. The same boxes always give the same lines.
 *
 * @param boxes - what the lines go around
 *
 * @returns what gives the way between two ends; `key` says what a line goes to, so the
 * ones that go to the same place may run together
 */
export const router = (boxes: readonly RouteBox[]) => {
	const taken: Taken[] = [];

	// what running over the lines that are there costs
	const crowdOf = (points: readonly Point[], key: string) => {
		let cost = 0;

		for (const [index, point] of points.entries()) {
			const before = points[index - 1];

			if (!before || before.x !== point.x || before.y === point.y)
				continue;

			const top = Math.min(before.y, point.y);
			const bottom = Math.max(before.y, point.y);

			for (const other of taken)
				if (
					other.key !== key &&
					Math.abs(other.x - point.x) < LANE - 1 &&
					other.top < bottom &&
					other.bottom > top
				)
					cost += OVER;
		}

		return cost;
	};

	const bestOf = (ways: readonly Point[][], key: string) => {
		let best: Point[] | undefined;
		let least = Infinity;

		// the shortest first: past the best one so far, none can be better, and the boxes
		// are looked at only for one that would be
		for (const { length, points } of ways
			.map((way) => ({
				length: lengthOf(way) + way.length * TURN,
				points: way,
			}))
			.toSorted((a, b) => a.length - b.length)) {
			if (length >= least) break;

			const cost = length + crowdOf(points, key);

			if (cost < least && isClear(points, boxes)) {
				best = points;
				least = cost;
			}
		}

		return best;
	};

	// the boxes of a column share their edges: each place is tried once
	const beside = [
		...new Set(
			boxes.flatMap((box) => [box.x - STUB, box.x + box.width + STUB]),
		),
	];
	const between = [
		...new Set(
			boxes.flatMap((box) => [
				box.y - AIR * 2,
				box.y + box.height + AIR * 2,
			]),
		),
	];

	return (start: RouteEnd, end: RouteEnd, key: string): Point[] => {
		const from = start.x + start.side * STUB;
		const to = end.x + end.side * STUB;
		const isFacing = start.side !== end.side;
		// where a line may go down: between the two when they face each other, past the
		// furthest when they look to the same side
		const [least, most] = isFacing
			? [Math.min(from, to), Math.max(from, to)]
			: start.side === 1
				? [Math.max(from, to), Infinity]
				: [-Infinity, Math.min(from, to)];
		const through = (x: number) => [
			start,
			{ x, y: start.y },
			{ x, y: end.y },
			end,
		];
		const direct = [
			...(isFacing
				? lanesAt((from + to) / 2)
				: [least, most].filter(Number.isFinite).flatMap(lanesAt)),
			from,
			to,
			...beside,
		].filter((x) => x >= least && x <= most);
		let points = bestOf(direct.map(through), key);

		if (!points) {
			// around: down beside one box, along a street between boxes, and down again
			const around = between.flatMap((y) =>
				[0, 1, 2].map((lane) => {
					const first = from + start.side * lane * LANE;
					const last = to + end.side * lane * LANE;

					return [
						start,
						{ x: first, y: start.y },
						{ x: first, y },
						{ x: last, y },
						{ x: last, y: end.y },
						end,
					];
				}),
			);

			points = bestOf(around, key);
		}

		// nothing is free, as with a box over another: the shortest one, over whatever it is
		points ??= through(
			isFacing ? (from + to) / 2 : start.side === 1 ? least : most,
		);

		for (const [index, point] of points.entries()) {
			const before = points[index - 1];

			if (before && before.x === point.x && before.y !== point.y)
				taken.push({
					key,
					bottom: Math.max(before.y, point.y),
					top: Math.min(before.y, point.y),
					x: point.x,
				});
		}

		return points;
	};
};
