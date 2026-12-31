import { type Point } from '../shell/view.model.ts';
import {
	childOf,
	childrenOf,
	createReader,
	type ElementReader,
	isSubProcess,
} from './bpmn-element.model.ts';
import {
	boundsOf,
	centreOf,
	edgeLabelBox,
	joinBoxes,
	LABEL_WIDTH,
	labelBox,
	settleLabels,
} from './bpmn-geometry.model.ts';
import { placeFile } from './bpmn-place.model.ts';
import {
	type Box,
	type BpmnDiagram,
	type BpmnEdge,
	type BpmnFile,
	type BpmnNode,
	type BpmnNodeType,
} from './bpmn.types.ts';
import { type BpmnProblem, readXml } from './bpmn.xml.ts';

/** How many nodes, and how many edges, one diagram draws; what is past them is left out. */
export const MAX_NODES = 4000;
export const MAX_EDGES = 8000;

/** How many diagrams of a file can be chosen, and how many points an edge may have. */
const MAX_DIAGRAMS = 200;
const MAX_POINTS = 500;

/** The furthest from zero something may be: past it, a drawing cannot be made of it. */
const FURTHEST = 1_000_000;

/** What is drawn under all the rest: it is around a sub-process, never in it. */
const GROUNDS = new Set<BpmnNodeType>(['group', 'lane', 'pool']);

const readNumber = (element: Element, name: string) => {
	const value = Number(element.getAttribute(name) ?? Number.NaN);

	return Math.abs(value) <= FURTHEST ? value : undefined;
};

const readBox = (element: Element | undefined): Box | undefined => {
	const bounds = element && childOf(element, 'Bounds');

	if (!bounds) return;

	const x = readNumber(bounds, 'x');
	const y = readNumber(bounds, 'y');
	const width = readNumber(bounds, 'width');
	const height = readNumber(bounds, 'height');

	if (
		x === undefined ||
		y === undefined ||
		width === undefined ||
		height === undefined
	)
		return;

	return { height: Math.max(height, 0), width: Math.max(width, 0), x, y };
};

const readPoints = (element: Element): Point[] =>
	childrenOf(element, 'waypoint')
		.slice(0, MAX_POINTS)
		.flatMap((point) => {
			const x = readNumber(point, 'x');
			const y = readNumber(point, 'y');

			return x === undefined || y === undefined ? [] : [{ x, y }];
		});

// the tool that wrote the file measured a name with a font of its own: its middle and its
// top are kept, and its lines are laid out again
const readLabel = (shape: Element, name: string): Box | undefined => {
	const label = childOf(shape, 'BPMNLabel');
	const box = readBox(label);

	return (
		box &&
		labelBox(
			name,
			{ x: box.x + box.width / 2, y: box.y },
			Math.max(LABEL_WIDTH, box.width),
		)
	);
};

const isNamedOutside = (type: BpmnNodeType) =>
	/Event$|Gateway$|^data/u.test(type);

const isInside = (inner: Box, outer: Box) => {
	const { x, y } = centreOf(inner);

	return (
		inner.width < outer.width &&
		x > outer.x &&
		x < outer.x + outer.width &&
		y > outer.y &&
		y < outer.y + outer.height
	);
};

const readShape = (
	reader: ElementReader,
	shape: Element,
): BpmnNode | undefined => {
	const element = reader.find(shape.getAttribute('bpmnElement'));
	const node = element && reader.readNode(element);
	const bounds = readBox(shape);

	if (!node || !bounds) return;

	const isExpanded = shape.getAttribute('isExpanded');
	const isHorizontal = shape.getAttribute('isHorizontal');
	const label =
		isNamedOutside(node.type) && node.name !== ''
			? (readLabel(shape, node.name) ??
				labelBox(node.name, {
					x: bounds.x + bounds.width / 2,
					y: bounds.y + bounds.height + 5,
				}))
			: undefined;

	return {
		...node,
		bounds,
		...(label && { label }),
		...(isSubProcess(node.type) &&
			isExpanded !== null && { isExpanded: isExpanded === 'true' }),
		...(node.type === 'pool' && {
			isExpanded:
				isExpanded !== 'false' &&
				reader.find(element.getAttribute('processRef')) !== undefined,
		}),
		...((node.type === 'pool' || node.type === 'lane') && {
			isVertical: isHorizontal === 'false',
		}),
		...(node.type === 'exclusiveGateway' &&
			shape.getAttribute('isMarkerVisible') === 'false' && {
				isPlain: true,
			}),
	};
};

const readLine = (
	reader: ElementReader,
	shape: Element,
	boxes: Map<string, Box>,
): BpmnEdge | undefined => {
	const element = reader.find(shape.getAttribute('bpmnElement'));
	const edge = element && reader.readEdge(element);

	if (!edge) return;

	const from = boxes.get(edge.source ?? '');
	const to = boxes.get(edge.target ?? '');
	const drawn = readPoints(shape);
	const points = drawn.length < 2 && from && to ? joinBoxes(from, to) : drawn;

	if (points.length < 2) return;

	return {
		...edge,
		points,
		...(edge.name !== '' && {
			label:
				readLabel(shape, edge.name) ?? edgeLabelBox(edge.name, points),
		}),
	};
};

// a sub-process with no word of whether it is open is, when something is drawn in it
const settleSubProcesses = (nodes: BpmnNode[]) => {
	for (const node of nodes) {
		if (!isSubProcess(node.type)) continue;

		node.isExpanded ??= nodes.some(
			(other) =>
				!GROUNDS.has(other.type) && isInside(other.bounds, node.bounds),
		);

		if (!node.isExpanded) node.markers.push('collapsed');
	}
};

const isSubProcessElement = ({ localName }: Element) =>
	/subprocess$|^transaction$/iu.test(localName);

const readDrawing = (
	reader: ElementReader,
	element: Element,
	id: string,
): BpmnDiagram | undefined => {
	const plane = childOf(element, 'BPMNPlane');

	if (!plane) return;

	const nodes = new Map<string, BpmnNode>();
	const edges = new Map<string, BpmnEdge>();
	/** The nodes whose name the file places. */
	const named = new Set<string>();
	let left = 0;

	for (const shape of childrenOf(plane, 'BPMNShape')) {
		if (nodes.size >= MAX_NODES) {
			left++;
			continue;
		}

		const node = readShape(reader, shape);

		// the same element drawn twice in a diagram is the first of the two
		if (node && !nodes.has(node.id)) nodes.set(node.id, node);
		if (node && readBox(childOf(shape, 'BPMNLabel'))) named.add(node.id);
	}

	const boxes = new Map(
		[...nodes.values()].map((node) => [node.id, node.bounds]),
	);

	for (const shape of childrenOf(plane, 'BPMNEdge')) {
		if (edges.size >= MAX_EDGES) {
			left++;
			continue;
		}

		const edge = readLine(reader, shape, boxes);

		if (!edge || edges.has(edge.id)) continue;

		// what joins a node that was left out would come from nowhere
		if (
			nodes.size >= MAX_NODES &&
			[edge.source, edge.target].some((id) => id && !nodes.has(id))
		)
			left++;
		else edges.set(edge.id, edge);
	}

	const drawn = { edges: [...edges.values()], nodes: [...nodes.values()] };
	const shown = reader.find(plane.getAttribute('bpmnElement'));

	settleSubProcesses(drawn.nodes);
	settleLabels(
		drawn.nodes.filter(({ id }) => !named.has(id)),
		drawn.edges,
	);

	return {
		...drawn,
		id,
		bounds: boundsOf(drawn),
		left,
		name:
			(shown && isSubProcessElement(shown) && reader.nameOf(shown)) ||
			element.getAttribute('name')?.trim() ||
			(shown && reader.nameOf(shown)) ||
			id,
	};
};

// a sub-process that is closed opens the diagram its inside is drawn in, and one that
// calls a process opens the one of that process
const joinDiagrams = (
	reader: ElementReader,
	diagrams: BpmnDiagram[],
	shownBy: Map<Element, string>,
) => {
	for (const diagram of diagrams)
		for (const node of diagram.nodes) {
			const element = reader.find(node.id);
			const inside =
				node.type === 'callActivity'
					? reader.find(element?.getAttribute('calledElement'))
					: element;
			const opens =
				node.isExpanded || !inside ? undefined : shownBy.get(inside);

			if (opens === undefined || opens === diagram.id) continue;

			node.opens = opens;

			const other = diagrams.find(({ id }) => id === opens);

			if (other) other.parent ??= diagram.id;
		}
};

/**
 * Reads a BPMN 2.0 file into its diagrams: what each of its nodes and flows is, where the
 * file says they go, and what is told of each. A file that says nothing of places gets
 * one diagram, placed here. Everything is kept as plain text.
 *
 * @param text - the XML of the file
 *
 * @returns the diagrams, none for a file with nothing to draw; or why it was not read
 */
export const readBpmn = (text: string): BpmnFile | { problem: BpmnProblem } => {
	if (text.trim() === '') return { diagrams: [] };

	const xml = readXml(text);

	if ('kind' in xml) return { problem: xml };

	const { root } = xml;

	// WSDL and DMN call their root the same
	if (
		root.localName !== 'definitions' ||
		!(
			root.namespaceURI?.includes('omg.org/spec/BPMN') ||
			childOf(root, 'process') ||
			childOf(root, 'collaboration')
		)
	)
		return { problem: { kind: 'notBpmn' } };

	const reader = createReader(xml);
	const diagrams: BpmnDiagram[] = [];
	const shownBy = new Map<Element, string>();

	for (const [index, element] of childrenOf(root, 'BPMNDiagram')
		.slice(0, MAX_DIAGRAMS)
		.entries()) {
		// two diagrams with the same id are still two
		const diagram = readDrawing(
			reader,
			element,
			`${element.getAttribute('id') ?? 'diagram'}#${index}`,
		);

		if (!diagram || diagram.nodes.length === 0) continue;

		const shown = reader.find(
			childOf(element, 'BPMNPlane')?.getAttribute('bpmnElement'),
		);

		diagrams.push(diagram);

		if (shown && !shownBy.has(shown)) shownBy.set(shown, diagram.id);
	}

	if (diagrams.length > 0) {
		joinDiagrams(reader, diagrams, shownBy);

		return { diagrams };
	}

	const placed = placeFile(reader, root, {
		edges: MAX_EDGES,
		nodes: MAX_NODES,
	});

	return {
		diagrams:
			placed.nodes.length > 0
				? [
						{
							...placed,
							id: 'placed',
							bounds: boundsOf(placed),
							isPlaced: true,
							name: root.getAttribute('name') ?? '',
						},
					]
				: [],
	};
};
