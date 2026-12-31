import { memo } from 'react';
import { kindOf } from './bpmn-look.model.ts';
import { type BpmnLabels } from './bpmn.labels.ts';
import {
	type BpmnDiagram,
	type BpmnEdge,
	type BpmnNode,
} from './bpmn.types.ts';
import { EdgeShape, NodeShape } from './BpmnShapes.tsx';

/** What goes under the flows: what others are inside of. */
const isGround = ({ isExpanded, type }: BpmnNode) =>
	type === 'pool' || type === 'lane' || type === 'group' || isExpanded;

const DEPTHS: Partial<Record<BpmnNode['type'], number>> = { lane: 1, pool: 0 };

const depthOf = ({ type }: BpmnNode) => DEPTHS[type] ?? 2;

/**
 * The nodes of a diagram in the order they are drawn: what is around others under them,
 * and the events on the edge of an activity over it.
 *
 * @param nodes - the nodes
 *
 * @returns what goes under the flows, and what goes over them
 */
export const stackNodes = (nodes: BpmnNode[]) => ({
	above: nodes
		.filter((node) => !isGround(node))
		.toSorted(
			(a, b) =>
				Number(a.type === 'boundaryEvent') -
				Number(b.type === 'boundaryEvent'),
		),
	below: nodes
		.filter(isGround)
		.toSorted(
			(a, b) =>
				depthOf(a) - depthOf(b) ||
				b.bounds.width * b.bounds.height -
					a.bounds.width * a.bounds.height,
		),
});

const touches = ({ source, target }: BpmnEdge, id: string | undefined) =>
	id !== undefined && (source === id || target === id);

export interface BpmnSceneProps {
	diagram: BpmnDiagram;
	/** The ids of what is looked for, the one on show first. */
	found: string[];
	labels: BpmnLabels;
	/** The node under the pointer. */
	hovered?: string;
	/** What was chosen: a node or an edge. */
	selected?: string;
	/** The node the keyboard comes to. */
	stop?: string;
}

/**
 * Everything a diagram has, in its place. It is drawn again when something of it is marked,
 * never while it moves.
 *
 * @param props - bpmn scene props
 *
 * @returns bpmn scene
 */
export const BpmnScene = memo(
	({ diagram, found, hovered, labels, selected, stop }: BpmnSceneProps) => {
		const { above, below } = stackNodes(diagram.nodes);
		const matches = new Set(found);
		const isMarking = diagram.edges.some((edge) => touches(edge, hovered));

		const stateOf = (edge: BpmnEdge) => {
			if (touches(edge, hovered)) return 'active';
			if (isMarking) return 'dim';

			return touches(edge, selected) ? 'active' : undefined;
		};

		const foundAs = (id: string) => {
			if (id === found[0]) return 'current';

			return matches.has(id) ? 'match' : undefined;
		};

		const draw = (node: BpmnNode) => (
			<NodeShape
				found={foundAs(node.id)}
				isSelected={node.id === selected}
				isStop={node.id === stop}
				key={node.id}
				node={node}
				title={`${kindOf(node, labels)}: ${node.name || labels.detail.unnamed}`}
			/>
		);

		return (
			<>
				{below.map(draw)}
				{diagram.edges.map((edge) => (
					<EdgeShape
						edge={edge}
						isSelected={edge.id === selected}
						key={edge.id}
						state={stateOf(edge)}
					/>
				))}
				{above.map(draw)}
			</>
		);
	},
);
