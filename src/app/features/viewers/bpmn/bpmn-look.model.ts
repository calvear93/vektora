import { type Point } from '../shell/view.model.ts';
import { type BpmnLabels } from './bpmn.labels.ts';
import {
	type Box,
	type BpmnDiagram,
	type BpmnEdge,
	type BpmnNode,
} from './bpmn.types.ts';

/** The side of a pool, or the top of what is open, where its name is. */
const HEAD = 30;

/** The ways an arrow of the keyboard goes. */
export const DIRECTIONS: Record<string, Point | undefined> = {
	ArrowDown: { x: 0, y: 1 },
	ArrowLeft: { x: -1, y: 0 },
	ArrowRight: { x: 1, y: 0 },
	ArrowUp: { x: 0, y: -1 },
};

/**
 * The part of a node that is pressed and looked at: all of it, or its name when others
 * are inside of it.
 *
 * @param node - the node
 *
 * @returns the box of that part
 */
export const faceOf = ({
	bounds,
	isExpanded,
	isVertical,
	type,
}: BpmnNode): Box => {
	if (type === 'lane' || (type === 'pool' && isExpanded))
		return isVertical
			? { ...bounds, height: Math.min(HEAD, bounds.height) }
			: { ...bounds, width: Math.min(HEAD, bounds.width) };

	return isExpanded
		? { ...bounds, height: Math.min(HEAD, bounds.height) }
		: bounds;
};

/**
 * The box around the points of an edge.
 *
 * @param edge - the edge
 *
 * @returns the box
 */
export const boxOfEdge = ({ points }: BpmnEdge): Box => {
	const xs = points.map(({ x }) => x);
	const ys = points.map(({ y }) => y);
	const x = Math.min(...xs);
	const y = Math.min(...ys);

	return { height: Math.max(...ys) - y, width: Math.max(...xs) - x, x, y };
};

const middle = (node: BpmnNode): Point => {
	const { height, width, x, y } = faceOf(node);

	return { x: x + width / 2, y: y + height / 2 };
};

/**
 * The nearest node to another one on one of its sides: what is straight ahead before what
 * is aside.
 *
 * @param nodes - all the nodes
 * @param from - the node it goes from
 * @param direction - the side, one unit that way
 *
 * @returns the node, when there is one on that side
 */
export const nextNode = (
	nodes: BpmnNode[],
	from: BpmnNode,
	direction: Point,
): BpmnNode | undefined => {
	const start = middle(from);
	let nearest: BpmnNode | undefined;
	let least = Number.POSITIVE_INFINITY;

	for (const node of nodes) {
		const { x, y } = middle(node);
		const ahead = (x - start.x) * direction.x + (y - start.y) * direction.y;
		const aside = Math.abs(
			(x - start.x) * direction.y + (y - start.y) * direction.x,
		);
		const cost = ahead + 2 * aside;

		if (node.id === from.id || ahead < 1 || cost >= least) continue;

		nearest = node;
		least = cost;
	}

	return nearest;
};

const plain = (text: string) =>
	text
		.normalize('NFD')
		.replaceAll(/\p{M}/gu, '')
		.replaceAll(/\s+/gu, ' ')
		.toLowerCase();

/**
 * The nodes with a name, or an id, that has what is looked for, from left to right. Case
 * and accents do not count.
 *
 * @param nodes - all the nodes
 * @param sought - what is looked for
 *
 * @returns the nodes, none while nothing is looked for
 */
export const findNodes = (nodes: BpmnNode[], sought: string) => {
	const wanted = plain(sought).trim();

	if (wanted === '') return [];

	return nodes
		.filter(
			({ id, name }) =>
				plain(name).includes(wanted) || plain(id).includes(wanted),
		)
		.toSorted((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y);
};

/**
 * What an element is, in the words of the person: `End event · Error`.
 *
 * @param item - the node or the edge
 * @param labels - the words
 *
 * @returns its kind
 */
export const kindOf = (item: BpmnEdge | BpmnNode, labels: BpmnLabels) =>
	[
		labels.types[item.type],
		'trigger' in item && item.trigger && labels.triggers[item.trigger],
		'isNonInterrupting' in item &&
			item.isNonInterrupting &&
			labels.detail.nonInterrupting,
	]
		.filter(Boolean)
		.join(' · ');

/** The flows of each node, by the end of them it is. */
export interface NodeFlows {
	incoming: BpmnEdge[];
	outgoing: BpmnEdge[];
}

/**
 * The flows that come to each node and leave it.
 *
 * @param diagram - the diagram
 *
 * @returns the flows of each node that has any, by its id
 */
export const flowsByNode = ({ edges }: Pick<BpmnDiagram, 'edges'>) => {
	const flows = new Map<string, NodeFlows>();
	const of = (id: string) => {
		const own = flows.get(id) ?? { incoming: [], outgoing: [] };

		flows.set(id, own);

		return own;
	};

	for (const edge of edges) {
		if (edge.source !== undefined) of(edge.source).outgoing.push(edge);
		if (edge.target !== undefined) of(edge.target).incoming.push(edge);
	}

	return flows;
};
