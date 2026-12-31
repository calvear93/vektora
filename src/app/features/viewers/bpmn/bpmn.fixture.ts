import { type BpmnLabels } from './bpmn.labels.ts';

const NAMESPACES = [
	['xmlns', 'http://www.omg.org/spec/BPMN/20100524/MODEL'],
	['xmlns:di', 'http://www.omg.org/spec/BPMN/20100524/DI'],
	['xmlns:dc', 'http://www.omg.org/spec/DD/20100524/DC'],
	['xmlns:wp', 'http://www.omg.org/spec/DD/20100524/DI'],
	['xmlns:camunda', 'http://camunda.org/schema/1.0/bpmn'],
	['xmlns:zeebe', 'http://camunda.org/schema/zeebe/1.0'],
]
	.map(([name, uri]) => `${name}="${uri}"`)
	.join(' ');

/**
 * A BPMN file with something in it: BPMN has no prefix, and the drawing has `di`, `dc`
 * and `wp`.
 *
 * @param body - what is in its root
 *
 * @returns the XML
 */
export const bpmn = (body: string) =>
	`<?xml version="1.0"?>\n<definitions ${NAMESPACES}>\n${body}\n</definitions>`;

/**
 * The drawing of some elements.
 *
 * @param plane - the id of what the diagram shows
 * @param shapes - the shapes and the edges in it
 * @param attributes - what the diagram says of itself
 *
 * @returns the XML
 */
export const diagram = (
	plane: string,
	shapes: string,
	attributes = 'id="D1"',
) =>
	`<di:BPMNDiagram ${attributes}><di:BPMNPlane bpmnElement="${plane}">${shapes}</di:BPMNPlane></di:BPMNDiagram>`;

/**
 * The place of a node.
 *
 * @param id - the id of the node
 * @param box - its `x`, `y`, `width` and `height`
 * @param attributes - what else is said of it
 * @param label - the box of its name
 *
 * @returns the XML
 */
export const shape = (
	id: string,
	box: number[],
	attributes = '',
	label?: number[],
) => {
	const bounds = ([x, y, width, height]: number[]) =>
		`<dc:Bounds x="${x}" y="${y}" width="${width}" height="${height}" />`;

	return `<di:BPMNShape bpmnElement="${id}" ${attributes}>${bounds(box)}${
		label ? `<di:BPMNLabel>${bounds(label)}</di:BPMNLabel>` : ''
	}</di:BPMNShape>`;
};

/**
 * The points of an edge.
 *
 * @param id - the id of the edge
 * @param points - its points
 *
 * @returns the XML
 */
export const line = (id: string, ...points: [number, number][]) =>
	`<di:BPMNEdge bpmnElement="${id}">${points
		.map(([x, y]) => `<wp:waypoint x="${x}" y="${y}" />`)
		.join('')}</di:BPMNEdge>`;

/**
 * A sequence flow.
 *
 * @param id - its id
 * @param source - the id of what it leaves
 * @param target - the id of what it comes to
 * @param name - its name
 *
 * @returns the XML
 */
export const flow = (id: string, source: string, target: string, name = '') =>
	`<sequenceFlow id="${id}" name="${name}" sourceRef="${source}" targetRef="${target}" />`;

// each kind is called as it is in the code
const byKey = new Proxy({}, { get: (_, key) => String(key) });

/** What the viewer says, for the tests. */
export const LABELS: BpmnLabels = {
	back: (name) => `Back to ${name}`,
	choose: 'Diagram of the file',
	diagram: 'BPMN diagram',
	empty: 'Nothing to draw',
	find: 'Find a step',
	findCount: (at, all) => `${at} of ${all}`,
	findNext: 'Next match',
	findPrevious: 'Previous match',
	invalid: (reason) => `Invalid: ${reason}`,
	left: (count) => `${count} left out`,
	placed: 'Placed here',
	triggers: byKey as BpmnLabels['triggers'],
	types: byKey as BpmnLabels['types'],
	detail: {
		close: 'Close the details',
		documentation: 'Documentation',
		id: 'Id',
		incoming: 'Comes from',
		nonInterrupting: 'does not interrupt',
		open: 'Open its diagram',
		outgoing: 'Goes to',
		properties: 'Properties',
		showSource: 'See in the source',
		title: 'Details',
		unnamed: 'No name',
	},
	problems: {
		doctype: (at) => `a doctype in line ${at}`,
		notBpmn: 'not BPMN',
		syntax: (message, at) => `line ${at}: ${message}`,
		tooLarge: (limit) => `more than ${limit} characters`,
		tooMany: (limit) => `more than ${limit} elements`,
	},
};
