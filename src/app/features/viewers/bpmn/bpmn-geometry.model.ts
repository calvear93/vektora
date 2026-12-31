import { type Point } from '../shell/view.model.ts';
import { LINE_HEIGHT, textWidth, wrapText } from './bpmn-text.model.ts';
import {
	type Box,
	type BpmnDiagram,
	type BpmnEdge,
	type BpmnNode,
} from './bpmn.types.ts';

/** The narrowest the lines of a name beside its element are laid out for. */
export const LABEL_WIDTH = 90;

/** How round a flow turns. */
const TURN = 7;

/** The room around all of a diagram. */
const PADDING = 12;

/**
 * The middle of a box.
 *
 * @param box - the box
 *
 * @returns its middle
 */
export const centreOf = ({ height, width, x, y }: Box): Point => ({
	x: x + width / 2,
	y: y + height / 2,
});

/**
 * The room a name takes beside its element, its lines centred.
 *
 * @param name - the name
 * @param middle - the middle of its upper edge
 * @param width - the width its lines are laid out for
 *
 * @returns the box of its lines
 */
export const labelBox = (
	name: string,
	middle: Point,
	width = LABEL_WIDTH,
): Box => {
	const lines = wrapText(name, width);
	const widest = Math.max(0, ...lines.map((line) => textWidth(line)));

	return {
		height: lines.length * LINE_HEIGHT,
		width: Math.ceil(widest),
		x: middle.x - Math.ceil(widest) / 2,
		y: middle.y,
	};
};

/**
 * Where the line from the middle of a box to a point leaves the box.
 *
 * @param box - the box
 * @param to - the point
 *
 * @returns the point of its edge; the middle, when the point is there
 */
export const leaveBox = (box: Box, to: Point): Point => {
	const centre = centreOf(box);
	const x = to.x - centre.x;
	const y = to.y - centre.y;

	if (x === 0 && y === 0) return centre;

	const share = Math.min(
		x === 0 ? Number.POSITIVE_INFINITY : box.width / 2 / Math.abs(x),
		y === 0 ? Number.POSITIVE_INFINITY : box.height / 2 / Math.abs(y),
		1,
	);

	return { x: centre.x + x * share, y: centre.y + y * share };
};

/**
 * The straight line between two boxes, from the edge of one to the edge of the other.
 *
 * @param from - the box it leaves
 * @param to - the box it comes to
 *
 * @returns its two ends
 */
export const joinBoxes = (from: Box, to: Box): Point[] => [
	leaveBox(from, centreOf(to)),
	leaveBox(to, centreOf(from)),
];

const distance = (from: Point, to: Point) =>
	Math.hypot(to.x - from.x, to.y - from.y);

/**
 * The point half way along a line, and whether the line goes up or down there.
 *
 * @param points - the points of the line
 *
 * @returns the point, and how the line goes through it
 */
export const middleOf = (points: Point[]) => {
	const lengths = points
		.slice(1)
		.map((point, index) => distance(points[index], point));
	let left = lengths.reduce((sum, length) => sum + length, 0) / 2;

	for (const [index, length] of lengths.entries()) {
		if (left > length && index < lengths.length - 1) {
			left -= length;
			continue;
		}

		const from = points[index];
		const to = points[index + 1];
		const share = length === 0 ? 0 : left / length;

		return {
			isSteep: Math.abs(to.y - from.y) > Math.abs(to.x - from.x),
			x: from.x + (to.x - from.x) * share,
			y: from.y + (to.y - from.y) * share,
		};
	}

	return { ...points[0], isSteep: false };
};

/**
 * Where the name of a flow goes when the file does not say: over the middle of it, or at
 * its right where it goes up or down.
 *
 * @param name - the name
 * @param points - the points of the flow
 *
 * @returns the box of its name
 */
export const edgeLabelBox = (name: string, points: Point[]): Box => {
	const { isSteep, x, y } = middleOf(points);
	const box = labelBox(name, { x, y });

	return isSteep
		? { ...box, x: x + 6, y: y - box.height / 2 }
		: { ...box, y: y - box.height - 4 };
};

/**
 * Moves the names under events and gateways over them where a flow goes through: it comes
 * to, or leaves, the foot of the node, and nothing does its top.
 *
 * @param nodes - the nodes; the place of their names is changed
 * @param edges - all the edges
 */
export const settleLabels = (nodes: BpmnNode[], edges: BpmnEdge[]) => {
	const ends = new Map<string, Point[]>();
	const note = (id: string | undefined, point: Point | undefined) => {
		if (id !== undefined && point)
			ends.set(id, [...(ends.get(id) ?? []), point]);
	};

	for (const { points, source, target } of edges) {
		note(source, points[0]);
		note(target, points.at(-1));
	}

	for (const { bounds, id, label, type } of nodes) {
		if (!label || !/Gateway$|^(?:catch|end|start|throw)Event$/u.test(type))
			continue;

		const own = ends.get(id) ?? [];
		const isAt = (y: number) =>
			own.some((point) => Math.abs(point.y - y) < 2);

		if (isAt(bounds.y + bounds.height) && !isAt(bounds.y))
			label.y = bounds.y - label.height - 5;
	}
};

const round = (value: number) => Math.round(value * 100) / 100;

const toward = (from: Point, to: Point, reach: number): Point => {
	const length = distance(from, to);
	const share = length === 0 ? 0 : reach / length;

	return {
		x: from.x + (to.x - from.x) * share,
		y: from.y + (to.y - from.y) * share,
	};
};

const at = ({ x, y }: Point) => `${round(x)} ${round(y)}`;

/**
 * A line through some points that turns with round corners.
 *
 * @param points - the points
 * @param shorten - how much is left out at its end: what an arrow covers
 *
 * @returns the `d` of an SVG path
 */
export const roundPath = (points: Point[], shorten = 0) => {
	const [start, ...rest] = points;
	const end = rest.pop();

	if (!start || !end) return '';

	let from = start;
	let path = `M ${at(start)}`;

	for (const [index, corner] of rest.entries()) {
		const to = rest[index + 1] ?? end;
		const reach = Math.min(
			TURN,
			distance(from, corner) / 2,
			distance(corner, to) / 2,
		);

		path += ` L ${at(toward(corner, from, reach))} Q ${at(corner)} ${at(toward(corner, to, reach))}`;
		from = corner;
	}

	const length = distance(from, end);

	return `${path} L ${at(toward(end, from, Math.min(shorten, length)))}`;
};

/**
 * Where a mark at an end of a line goes, turned as the line is there.
 *
 * @param points - the points of the line
 * @param end - which end of it
 *
 * @returns the `transform` that takes a mark drawn at zero, pointing right, to that end
 */
export const markAt = (points: Point[], end: 'end' | 'start') => {
	const line = end === 'end' ? points : points.toReversed();
	const tip = line.at(-1)!;
	// two points in the same place say nothing of where a line goes
	const from = line.findLast((point) => distance(point, tip) > 0.5) ?? tip;
	const angle = (Math.atan2(tip.y - from.y, tip.x - from.x) * 180) / Math.PI;

	return `translate(${at(tip)}) rotate(${round(angle)})`;
};

/**
 * What all of a diagram takes: its nodes, its flows and the names beside them.
 *
 * @param nodes - the nodes
 * @param edges - the edges
 *
 * @returns the box around them, with some room; an empty one for nothing
 */
export const boundsOf = ({
	edges,
	nodes,
}: Pick<BpmnDiagram, 'edges' | 'nodes'>): Box => {
	let left = Number.POSITIVE_INFINITY;
	let top = Number.POSITIVE_INFINITY;
	let right = Number.NEGATIVE_INFINITY;
	let bottom = Number.NEGATIVE_INFINITY;

	const take = ({ height, width, x, y }: Box) => {
		left = Math.min(left, x);
		top = Math.min(top, y);
		right = Math.max(right, x + width);
		bottom = Math.max(bottom, y + height);
	};

	for (const { bounds, label } of nodes) {
		take(bounds);
		if (label) take(label);
	}

	for (const { label, points } of edges) {
		for (const point of points) take({ ...point, height: 0, width: 0 });
		if (label) take(label);
	}

	if (left > right) return { height: 0, width: 0, x: 0, y: 0 };

	return {
		height: bottom - top + 2 * PADDING,
		width: right - left + 2 * PADDING,
		x: left - PADDING,
		y: top - PADDING,
	};
};
