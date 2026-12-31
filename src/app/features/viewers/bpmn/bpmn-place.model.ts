import { type Point } from '../shell/view.model.ts';
import {
	childOf,
	childrenOf,
	type ElementReader,
	isEdgeType,
	isSubProcess,
	typeOf,
} from './bpmn-element.model.ts';
import {
	centreOf,
	edgeLabelBox,
	joinBoxes,
	labelBox,
	settleLabels,
} from './bpmn-geometry.model.ts';
import {
	type LayoutEdge,
	layoutFlow,
	type LayoutItem,
} from './bpmn-layout.model.ts';
import { LINE_HEIGHT, wrapText } from './bpmn-text.model.ts';
import {
	type Box,
	type BpmnEdge,
	type BpmnNode,
	type BpmnNodeType,
} from './bpmn.types.ts';

/** The band with the name of a pool or a lane. */
const BAND = 30;

/** The room between two pools. */
const POOL_GAP = 56;

/** The size of a pool that says nothing of what is in it. */
const BLANK_POOL = { height: 60, width: 480 };

/** The room of an open sub-process around what is in it, and over it, for its name. */
const INSET = 8;
const HEAD = 24;

/** How far apart the events on the edge of an activity are: their names go between them. */
const BOUNDARY_GAP = 112;

/** How far under them their flows turn, and how much further each does than the last. */
const DROP = 14;
const DROP_STEP = 9;

const EVENT = 36;

/** The room between a node and what is told beside it, and between two of those. */
const ASIDE_GAP = 18;

/** How deep a sub-process is drawn with what is in it. */
const MAX_DEPTH = 8;

const ASIDES = new Set<BpmnNodeType>([
	'annotation',
	'dataInput',
	'dataObject',
	'dataOutput',
	'dataStore',
]);

/** Something that was placed, from a corner at zero. */
interface Placed {
	edges: BpmnEdge[];
	height: number;
	nodes: BpmnNode[];
	width: number;
}

/** How much is drawn at most. */
export interface Budget {
	edges: number;
	nodes: number;
}

/** What a node is before it has a place. */
interface Draft {
	element: Element;
	height: number;
	node: Omit<BpmnNode, 'bounds'>;
	width: number;
	/** What is inside of it, when it is open. */
	inner?: Placed;
}

const moveBox = (box: Box, by: Point): Box => ({
	...box,
	x: box.x + by.x,
	y: box.y + by.y,
});

const move = (
	{ edges, nodes }: Pick<Placed, 'edges' | 'nodes'>,
	by: Point,
) => ({
	edges: edges.map((edge) => ({
		...edge,
		points: edge.points.map(({ x, y }) => ({ x: x + by.x, y: y + by.y })),
		...(edge.label && { label: moveBox(edge.label, by) }),
	})),
	nodes: nodes.map((node) => ({
		...node,
		bounds: moveBox(node.bounds, by),
		...(node.label && { label: moveBox(node.label, by) }),
	})),
});

const around = (centre: Point, { height, width }: Draft): Box => ({
	height,
	width,
	x: centre.x - width / 2,
	y: centre.y - height / 2,
});

const sizeOf = ({ name, type }: Omit<BpmnNode, 'bounds'>) => {
	if (type.endsWith('Event')) return { height: EVENT, width: EVENT };
	if (type.endsWith('Gateway')) return { height: 50, width: 50 };
	if (type === 'dataStore') return { height: 46, width: 50 };
	if (type === 'annotation')
		return {
			height: Math.max(28, wrapText(name, 130).length * LINE_HEIGHT + 10),
			width: 146,
		};
	if (ASIDES.has(type)) return { height: 46, width: 36 };

	return { height: 72, width: 120 };
};

const isNamedOutside = (type: BpmnNodeType) =>
	type.endsWith('Event') || type.endsWith('Gateway');

const ORIGIN = { x: 0, y: 0 };

/** The width of the name of an event on the edge of an activity: up to the one before. */
const EVENT_LABEL = BOUNDARY_GAP - EVENT - 8;

// the name of a node when it goes under it, not in it
const nameBelow = ({ name, type }: Omit<BpmnNode, 'bounds'>) =>
	type !== 'annotation' && (isNamedOutside(type) || ASIDES.has(type))
		? name
		: '';

// the room a node takes: what is told of it goes over it, its name and its events under
const toItem = (
	one: Draft,
	over: Draft[],
	events: Draft[],
	lane: number,
): LayoutItem => {
	const name = labelBox(nameBelow(one.node), ORIGIN);
	const half = one.height / 2;
	const names = events.map(
		({ node }) => labelBox(node.name, ORIGIN, EVENT_LABEL).height - 10,
	);

	return {
		id: one.node.id,
		lane,
		width: one.width,
		above:
			half +
			over.reduce((sum, { height }) => sum + height + ASIDE_GAP, 0),
		below:
			half +
			(name.height > 0 ? name.height + 5 : 0) +
			(events.length > 0
				? EVENT / 2 +
					Math.max(...names, DROP + events.length * DROP_STEP)
				: 0),
		room: Math.max(
			one.width,
			name.width,
			...over.map(({ node, width }) => {
				const beside = labelBox(nameBelow(node), ORIGIN).width;

				return beside > 0 ? width + 2 * beside + 12 : width;
			}),
		),
	};
};

const placeNode = ({ node }: Draft, bounds: Box): BpmnNode => {
	const name = nameBelow(node);

	return {
		...node,
		bounds,
		...(name !== '' && {
			label: labelBox(name, {
				x: bounds.x + bounds.width / 2,
				y: bounds.y + bounds.height + 5,
			}),
		}),
	};
};

// what is told of a node is over it, joined by a line that goes down: its name is beside
const placeAside = (aside: Draft, centre: Point): BpmnNode => {
	const bounds = around(centre, aside);
	const name = nameBelow(aside.node);
	const label = labelBox(name, ORIGIN);

	return {
		...aside.node,
		bounds,
		...(name !== '' && {
			label: {
				...label,
				x: bounds.x + bounds.width + 6,
				y: centre.y - label.height / 2,
			},
		}),
	};
};

// the flow of an event on the edge of an activity goes down: its name is at its left
const placeEvent = (event: Draft, centre: Point): BpmnNode => {
	const { name } = event.node;
	const label = labelBox(name, ORIGIN, EVENT_LABEL);

	return {
		...event.node,
		bounds: around(centre, event),
		...(name !== '' && {
			label: {
				...label,
				x: centre.x - EVENT / 2 - 5 - label.width,
				y: centre.y + 6,
			},
		}),
	};
};

// a message goes up or down from one pool to another, and turns between them: its name is
// there too, over what is around the pools and not over what is in them
const joinPools = (from: Box, to: Box, name: string, pools: Box[]) => {
	const [source, target] = [centreOf(from), centreOf(to)];
	const isDown = source.y < target.y;
	const start = isDown ? from.y + from.height : from.y;
	const end = isDown ? to.y : to.y + to.height;

	// a pool that is one end of it is met right where the other end is
	if (pools.includes(to)) target.x = source.x;
	else if (pools.includes(from)) source.x = target.x;

	const pool = pools.find(
		({ height, y }) => source.y >= y && source.y <= y + height,
	);
	let turn = (start + end) / 2;

	if (pool)
		turn = isDown
			? pool.y + pool.height + POOL_GAP / 2
			: pool.y - POOL_GAP / 2;

	const label = labelBox(name, {
		x: (source.x + target.x) / 2,
		y: turn,
	});

	if (source.x === target.x)
		return {
			label: { ...label, x: source.x + 7, y: turn - label.height / 2 },
			points: [
				{ x: source.x, y: start },
				{ x: target.x, y: end },
			],
		};

	return {
		label: { ...label, y: turn - label.height - 4 },
		points: [
			{ x: source.x, y: start },
			{ x: source.x, y: turn },
			{ x: target.x, y: turn },
			{ x: target.x, y: end },
		],
	};
};

/** The lanes with none inside of them, and how deep each is; the others are around them. */
interface LaneRow {
	depth: number;
	element: Element;
	/** The first and the last of the rows it takes. */
	first: number;
	last: number;
}

const readLanes = (process: Element) => {
	const lanes: LaneRow[] = [];
	let rows = 0;
	let depth = 0;

	const read = (set: Element, level: number) => {
		for (const element of childrenOf(set, 'lane')) {
			const inner = childOf(element, 'childLaneSet');
			const first = rows;

			depth = Math.max(depth, level + 1);

			if (inner && level < MAX_DEPTH && childOf(inner, 'lane'))
				read(inner, level + 1);
			else rows++;

			lanes.push({ depth: level, element, first, last: rows - 1 });
		}
	};

	for (const set of childrenOf(process, 'laneSet')) read(set, 0);

	return { depth, lanes, rows };
};

/**
 * Places what a file says when it does not say where: its processes from left to right,
 * its pools one under the other.
 *
 * @param reader - what reads the elements of the file
 * @param root - the root of the file
 * @param budget - how much may be drawn; what is drawn is taken from it
 *
 * @returns the nodes and the edges, and how many were left out
 */
export const placeFile = (
	reader: ElementReader,
	root: Element,
	budget: Budget,
) => {
	let left = 0;

	const draft = (element: Element, depth: number): Draft[] => {
		const node = reader.readNode(element);

		if (!node) return [];

		if (budget.nodes <= 0) {
			left++;

			return [];
		}

		budget.nodes--;

		const hasFlow =
			isSubProcess(node.type) &&
			[...element.children].some((child) => {
				const type = typeOf(child);

				return type !== undefined && !isEdgeType(type);
			});

		if (!hasFlow || depth >= MAX_DEPTH) {
			if (isSubProcess(node.type)) node.markers.push('collapsed');

			return [{ element, node, ...sizeOf(node) }];
		}

		const inner = placeFlow(element, depth + 1);

		return [
			{
				element,
				height: inner.height + HEAD + INSET,
				inner,
				node: { ...node, isExpanded: true },
				width: Math.max(160, inner.width + 2 * INSET),
			},
		];
	};

	// what is told of a node goes over it: a note, the data it uses
	const readAsides = (scope: Element, asides: Draft[], drafts: Draft[]) => {
		const hosts = new Set(drafts.map(({ node }) => node.id));
		const free = new Map(asides.map((aside) => [aside.node.id, aside]));
		const taken = new Map<string, Draft[]>();
		const links = [
			...childrenOf(scope, 'association'),
			...drafts.flatMap(({ element }) =>
				[...element.children].filter(
					(child) => typeOf(child) === 'dataAssociation',
				),
			),
		];

		for (const link of links) {
			const edge = reader.readEdge(link);
			const ends = [edge?.source ?? '', edge?.target ?? ''];

			for (const [one, other] of [ends, ends.toReversed()]) {
				const aside = free.get(one);

				if (!aside || !hosts.has(other)) continue;

				free.delete(one);
				taken.set(other, [...(taken.get(other) ?? []), aside]);
			}
		}

		return { free: [...free.values()], taken };
	};

	// a declaration: what is drawn of a sub-process, and a flow, are inside of each other
	function placeFlow(
		scope: Element,
		depth: number,
		rowOf = new Map<string, number>(),
		rows = 1,
	): Placed & { bands: { height: number; y: number }[] } {
		const hasReferences =
			childOf(scope, 'dataObjectReference') !== undefined;
		const all = [...scope.children]
			.filter((child) => {
				const type = typeOf(child);

				return (
					type !== undefined &&
					!isEdgeType(type) &&
					type !== 'group' &&
					!(hasReferences && child.localName === 'dataObject')
				);
			})
			.flatMap((child) => draft(child, depth));
		const known = new Set(all.map(({ node }) => node.id));
		const hostOf = ({ element, node }: Draft) => {
			const host = reader.find(element.getAttribute('attachedToRef'));
			const id = host && reader.idOf(host);

			return node.type === 'boundaryEvent' && id && known.has(id)
				? id
				: undefined;
		};
		const attached = new Map<string, Draft[]>();
		const drafts: Draft[] = [];
		const asides: Draft[] = [];

		for (const one of all) {
			const host = hostOf(one);

			if (host !== undefined)
				attached.set(host, [...(attached.get(host) ?? []), one]);
			else if (ASIDES.has(one.node.type)) asides.push(one);
			else drafts.push(one);
		}

		const { free, taken } = readAsides(scope, asides, drafts);

		// the names of the events of an activity need their room under it
		for (const one of drafts) {
			const count = attached.get(one.node.id)?.length ?? 0;

			if (count > 1)
				one.width = Math.max(one.width, count * BOUNDARY_GAP + 8);
		}

		const items = [...drafts, ...free].map((one) =>
			toItem(
				one,
				taken.get(one.node.id) ?? [],
				attached.get(one.node.id) ?? [],
				rowOf.get(one.node.id) ?? 0,
			),
		);

		// where the events of an activity are, from its middle
		const drops = new Map<
			string,
			{ at: Point; host: string; reach: number }
		>();

		for (const one of drafts)
			for (const [index, { node }] of (
				attached.get(one.node.id) ?? []
			).entries())
				drops.set(node.id, {
					host: one.node.id,
					reach: DROP + index * DROP_STEP,
					at: {
						x: one.width / 2 - 26 - index * BOUNDARY_GAP,
						y: one.height / 2,
					},
				});

		const flows = childrenOf(scope, 'sequenceFlow').flatMap((element) => {
			const flow = reader.readEdge(element);

			if (!flow?.source || !flow.target) return [];

			if (budget.edges <= 0) {
				left++;

				return [];
			}

			budget.edges--;

			return [{ ...flow, source: flow.source, target: flow.target }];
		});
		const layout = layoutFlow(
			items,
			flows.map((flow): LayoutEdge => {
				const drop = drops.get(flow.source);
				const { height, width } = labelBox(flow.name, ORIGIN);

				return {
					id: flow.id,
					label: { height, width },
					source: drop?.host ?? flow.source,
					target: flow.target,
					...(drop && {
						drop: {
							reach: drop.reach,
							x: drop.at.x,
							y: drop.at.y + EVENT / 2,
						},
					}),
				};
			}),
			rows,
		);
		const nodes: BpmnNode[] = [];
		const edges: BpmnEdge[] = [];

		for (const one of [...drafts, ...free]) {
			const centre = layout.centres.get(one.node.id)!;
			const bounds = around(centre, one);
			let top = bounds.y;

			nodes.push(placeNode(one, bounds));

			if (one.inner) {
				const inner = move(one.inner, {
					x: bounds.x + (bounds.width - one.inner.width) / 2,
					y: bounds.y + HEAD,
				});

				nodes.push(...inner.nodes);
				edges.push(...inner.edges);
			}

			for (const aside of taken.get(one.node.id) ?? []) {
				top -= ASIDE_GAP + aside.height;

				nodes.push(
					placeAside(aside, {
						x: centre.x,
						y: top + aside.height / 2,
					}),
				);
			}

			for (const event of attached.get(one.node.id) ?? []) {
				const { at } = drops.get(event.node.id)!;

				nodes.push(
					placeEvent(event, {
						x: centre.x + at.x,
						y: centre.y + at.y,
					}),
				);
			}
		}

		for (const flow of flows) {
			const placed = layout.edges.get(flow.id);

			if (placed)
				edges.push({
					...flow,
					points: placed.points,
					...(placed.label && {
						label: labelBox(flow.name, placed.label),
					}),
				});
		}

		return {
			bands: layout.lanes,
			edges,
			height: layout.height,
			nodes,
			width: layout.width,
		};
	}

	const placeProcess = (process: Element, isInPool: boolean): Placed => {
		const { depth, lanes, rows } = readLanes(process);
		const rowOf = new Map(
			lanes
				.toSorted((a, b) => a.depth - b.depth)
				.flatMap(({ element, first }) =>
					childrenOf(element, 'flowNodeRef').flatMap(
						({ textContent }): [string, number][] => {
							const node = reader.find(textContent);

							return node ? [[reader.idOf(node), first]] : [];
						},
					),
				),
		);
		const flow = placeFlow(process, 0, rowOf, Math.max(1, rows));
		const inset = (isInPool ? BAND : 0) + depth * BAND;
		const inner = move(flow, { x: inset, y: 0 });
		const width = flow.width + inset;
		const bands = lanes.flatMap(
			({ depth: level, element, first, last }) => {
				const node = reader.readNode(element);
				const from = flow.bands[first];
				const to = flow.bands[last];
				const x = (isInPool ? BAND : 0) + level * BAND;

				return node && from && to
					? [
							{
								...node,
								bounds: {
									height: to.y + to.height - from.y,
									width: width - x,
									x,
									y: from.y,
								},
							},
						]
					: [];
			},
		);

		return {
			edges: inner.edges,
			height: flow.height,
			nodes: [...bands, ...inner.nodes],
			width,
		};
	};

	const nodes: BpmnNode[] = [];
	const edges: BpmnEdge[] = [];
	const pools: BpmnNode[] = [];
	const collaborations = childrenOf(root, 'collaboration');
	const participants = collaborations.flatMap((collaboration) =>
		childrenOf(collaboration, 'participant'),
	);
	const pooled = new Set<Element>();
	let y = 0;

	const add = (placed: Placed) => {
		const moved = move(placed, { x: 0, y });

		nodes.push(...moved.nodes);
		edges.push(...moved.edges);
		y += placed.height + POOL_GAP;
	};

	for (const participant of participants) {
		const pool = reader.readNode(participant);
		const process = reader.find(participant.getAttribute('processRef'));

		if (!pool) continue;

		const isOpen = process !== undefined && !pooled.has(process);
		const inner = isOpen
			? placeProcess(process, true)
			: { ...BLANK_POOL, edges: [], nodes: [] };

		if (isOpen) pooled.add(process);

		const drawn = {
			...pool,
			bounds: { height: inner.height, width: inner.width, x: 0, y },
			isExpanded: isOpen,
		};

		pools.push(drawn);
		nodes.push(drawn);
		add(inner);
	}

	// all the pools are as wide as the widest, and so are the lanes that end with them
	const widest = Math.max(0, ...pools.map(({ bounds }) => bounds.width));

	for (const node of nodes)
		if (node.type === 'pool' || node.type === 'lane')
			node.bounds.width = widest - node.bounds.x;

	for (const process of childrenOf(root, 'process'))
		if (!pooled.has(process)) add(placeProcess(process, false));

	// what is written beside the pools goes under all of them
	let x = 0;

	for (const element of collaborations.flatMap((collaboration) =>
		childrenOf(collaboration, 'textAnnotation'),
	))
		for (const { height, node, width } of draft(element, 0)) {
			nodes.push({ ...node, bounds: { height, width, x, y } });
			x += width + ASIDE_GAP;
		}

	// what joins things wherever they are: with everything in its place
	const boxes = new Map(nodes.map(({ id, bounds }) => [id, bounds]));

	for (const element of root.getElementsByTagName('*')) {
		const type = typeOf(element);

		if (
			type !== 'association' &&
			type !== 'dataAssociation' &&
			type !== 'messageFlow'
		)
			continue;

		const edge = reader.readEdge(element);
		const from = boxes.get(edge?.source ?? '');
		const to = boxes.get(edge?.target ?? '');

		if (!edge || !from || !to) continue;

		if (budget.edges <= 0) {
			left++;
			continue;
		}

		budget.edges--;

		if (type === 'messageFlow') {
			const { label, points } = joinPools(
				from,
				to,
				edge.name,
				pools.map(({ bounds }) => bounds),
			);

			edges.push({
				...edge,
				points,
				...(edge.name !== '' && { label }),
			});
			continue;
		}

		const points = joinBoxes(from, to);

		edges.push({
			...edge,
			points,
			...(edge.name !== '' && { label: edgeLabelBox(edge.name, points) }),
		});
	}

	settleLabels(nodes, edges);

	return { edges, left, nodes };
};
