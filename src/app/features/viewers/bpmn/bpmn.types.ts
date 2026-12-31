import { type Point, type Size } from '../shell/view.model.ts';

/** What a node of a diagram is. */
export type BpmnNodeType =
	| 'adHocSubProcess'
	| 'annotation'
	| 'boundaryEvent'
	| 'businessRuleTask'
	| 'callActivity'
	| 'catchEvent'
	| 'complexGateway'
	| 'dataInput'
	| 'dataObject'
	| 'dataOutput'
	| 'dataStore'
	| 'endEvent'
	| 'eventGateway'
	| 'eventSubProcess'
	| 'exclusiveGateway'
	| 'group'
	| 'inclusiveGateway'
	| 'lane'
	| 'manualTask'
	/** Of a kind this viewer has no drawing for: a box with its name. */
	| 'other'
	| 'parallelGateway'
	| 'pool'
	| 'receiveTask'
	| 'scriptTask'
	| 'sendTask'
	| 'serviceTask'
	| 'startEvent'
	| 'subProcess'
	| 'task'
	| 'throwEvent'
	| 'transaction'
	| 'userTask';

/** What an edge of a diagram is. */
export type BpmnEdgeType =
	'association' | 'dataAssociation' | 'messageFlow' | 'sequenceFlow';

export type BpmnType = BpmnEdgeType | BpmnNodeType;

/** What an event waits for, or makes happen. */
export type BpmnTrigger =
	| 'cancel'
	| 'compensation'
	| 'conditional'
	| 'error'
	| 'escalation'
	| 'link'
	| 'message'
	| 'multiple'
	| 'parallelMultiple'
	| 'signal'
	| 'terminate'
	| 'timer';

/** What is drawn at the foot of an activity, a pool or a data object. */
export type BpmnMarker =
	'adHoc' | 'collapsed' | 'compensation' | 'loop' | 'parallel' | 'sequential';

/** A place, and the size of what is there. */
export interface Box extends Point, Size {}

/** Something that is said of an element, under the name the file gives it. */
export interface BpmnProperty {
	name: string;
	value: string;
}

/** What is told of an element when it is looked at. */
export interface BpmnDetail {
	properties: BpmnProperty[];
	documentation?: string;
	/** The line of the file it begins at, from 1. */
	line?: number;
}

export interface BpmnNode {
	id: string;
	bounds: Box;
	detail: BpmnDetail;
	markers: BpmnMarker[];
	name: string;
	type: BpmnNodeType;
	/** Whether what is in it is drawn: a sub-process that is open, a pool with its process. */
	isExpanded?: boolean;
	/** Whether an event leaves what it interrupts going on. */
	isNonInterrupting?: boolean;
	/** Whether an exclusive gateway is drawn with no cross. */
	isPlain?: boolean;
	/** Whether a gateway of events begins the process. */
	isStarting?: boolean;
	/** Whether a pool or a lane goes from top to bottom. */
	isVertical?: boolean;
	/** Where its name goes, when it goes beside it. */
	label?: Box;
	/** The diagram of the file that shows what is in it. */
	opens?: string;
	trigger?: BpmnTrigger;
}

export interface BpmnEdge {
	id: string;
	detail: BpmnDetail;
	name: string;
	points: Point[];
	type: BpmnEdgeType;
	/** Whether an association says where it goes: at its end, or at both. */
	heads?: 'both' | 'end';
	/** Whether it is taken when a condition holds, and that is drawn at its start. */
	isConditional?: boolean;
	/** Whether it is the one taken when no condition holds. */
	isDefault?: boolean;
	label?: Box;
	source?: string;
	target?: string;
}

/** One drawing of a file. */
export interface BpmnDiagram {
	id: string;
	/** What all of it takes. */
	bounds: Box;
	edges: BpmnEdge[];
	/** How many elements were left out, past what is drawn. */
	left: number;
	name: string;
	nodes: BpmnNode[];
	/** Whether it was placed here: the file says what there is, not where. */
	isPlaced?: boolean;
	/** The diagram that shows what this one is the inside of. */
	parent?: string;
}

export interface BpmnFile {
	diagrams: BpmnDiagram[];
}
