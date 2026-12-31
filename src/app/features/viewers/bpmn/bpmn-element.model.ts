import {
	type BpmnDetail,
	type BpmnEdge,
	type BpmnMarker,
	type BpmnNode,
	type BpmnNodeType,
	type BpmnProperty,
	type BpmnTrigger,
	type BpmnType,
} from './bpmn.types.ts';
import { type XmlFile } from './bpmn.xml.ts';

/** What is kept of one element for its detail: how many properties, and how long each. */
export const MAX_PROPERTIES = 100;
export const MAX_VALUE = 20_000;

/** How deep what a tool adds to an element is read. */
const MAX_DEPTH = 12;

const TYPES: Record<string, BpmnType | undefined> = {
	adHocSubProcess: 'adHocSubProcess',
	association: 'association',
	boundaryEvent: 'boundaryEvent',
	businessRuleTask: 'businessRuleTask',
	callActivity: 'callActivity',
	callChoreography: 'other',
	callConversation: 'other',
	choreographyTask: 'other',
	complexGateway: 'complexGateway',
	conversation: 'other',
	conversationLink: 'association',
	dataInput: 'dataInput',
	dataInputAssociation: 'dataAssociation',
	dataObject: 'dataObject',
	dataObjectReference: 'dataObject',
	dataOutput: 'dataOutput',
	dataOutputAssociation: 'dataAssociation',
	dataStore: 'dataStore',
	dataStoreReference: 'dataStore',
	endEvent: 'endEvent',
	event: 'throwEvent',
	eventBasedGateway: 'eventGateway',
	exclusiveGateway: 'exclusiveGateway',
	group: 'group',
	implicitThrowEvent: 'throwEvent',
	inclusiveGateway: 'inclusiveGateway',
	intermediateCatchEvent: 'catchEvent',
	intermediateThrowEvent: 'throwEvent',
	lane: 'lane',
	manualTask: 'manualTask',
	messageFlow: 'messageFlow',
	parallelGateway: 'parallelGateway',
	participant: 'pool',
	receiveTask: 'receiveTask',
	scriptTask: 'scriptTask',
	sendTask: 'sendTask',
	sequenceFlow: 'sequenceFlow',
	serviceTask: 'serviceTask',
	startEvent: 'startEvent',
	subChoreography: 'other',
	subConversation: 'other',
	subProcess: 'subProcess',
	task: 'task',
	textAnnotation: 'annotation',
	transaction: 'transaction',
	userTask: 'userTask',
};

const EDGES = new Set<BpmnType>([
	'association',
	'dataAssociation',
	'messageFlow',
	'sequenceFlow',
]);

const TRIGGERS: Record<string, BpmnTrigger | undefined> = {
	cancelEventDefinition: 'cancel',
	compensateEventDefinition: 'compensation',
	conditionalEventDefinition: 'conditional',
	errorEventDefinition: 'error',
	escalationEventDefinition: 'escalation',
	linkEventDefinition: 'link',
	messageEventDefinition: 'message',
	signalEventDefinition: 'signal',
	terminateEventDefinition: 'terminate',
	timerEventDefinition: 'timer',
};

/** What an element has that is drawn, or said already: it is not a property of it. */
const DRAWN = new Set([
	'attachedToRef',
	'childLaneSet',
	'dataInputAssociation',
	'dataOutputAssociation',
	'documentation',
	'flowNodeRef',
	'id',
	'incoming',
	'ioSpecification',
	'laneSet',
	'name',
	'outgoing',
	'property',
	'sourceRef',
	'targetRef',
	'text',
]);

/** The codes what an event refers to may have. */
const CODES = ['errorCode', 'escalationCode'];

/** The attributes that name one of many: a property, a parameter, a header. */
const NAMING = ['name', 'key', 'target'];

/**
 * Whether what is drawn joins two others.
 *
 * @param type - what it is
 *
 * @returns `true` for a flow or an association
 */
export const isEdgeType = (type: BpmnType) => EDGES.has(type);

/**
 * Whether what is drawn is a sub-process, of any kind.
 *
 * @param type - what it is
 *
 * @returns `true` for one
 */
export const isSubProcess = (type: BpmnType) =>
	type === 'transaction' || /subprocess/iu.test(type);

/**
 * What an element of the file is. The prefix of its namespace is whatever the tool that
 * wrote the file chose: only its own name counts.
 *
 * @param element - the element
 *
 * @returns its type; nothing for what is not drawn
 */
export const typeOf = (element: Element): BpmnType | undefined => {
	const type = Object.hasOwn(TYPES, element.localName)
		? TYPES[element.localName]
		: undefined;

	return type === 'subProcess' &&
		element.getAttribute('triggeredByEvent') === 'true'
		? 'eventSubProcess'
		: type;
};

/**
 * The children of an element with a name, whatever their prefix.
 *
 * @param element - the element
 * @param name - the name, with no prefix
 *
 * @returns the children
 */
export const childrenOf = (element: Element, name: string) =>
	[...element.children].filter(({ localName }) => localName === name);

/**
 * The first child of an element with a name, whatever its prefix.
 *
 * @param element - the element
 * @param name - the name, with no prefix
 *
 * @returns the child, when there is one
 */
export const childOf = (element: Element, name: string) =>
	[...element.children].find(({ localName }) => localName === name);

const clip = (text: string) => {
	const trimmed = text.trim();

	return trimmed.length > MAX_VALUE
		? `${trimmed.slice(0, MAX_VALUE)}…`
		: trimmed;
};

/** What reads the elements of one file. */
export interface ElementReader {
	/** The element with an id; a name with a prefix (`ns:Task_1`) finds it too. */
	find: (reference: string | null | undefined) => Element | undefined;
	idOf: (element: Element) => string;
	nameOf: (element: Element) => string;
	/** An edge, with no points yet. */
	readEdge: (element: Element) => Omit<BpmnEdge, 'points'> | undefined;
	/** A node, with no place yet. */
	readNode: (element: Element) => Omit<BpmnNode, 'bounds'> | undefined;
}

/**
 * Reads the elements of a file, one by one: what each is, and what is told of it.
 *
 * @param file - the XML of the file
 *
 * @returns the reader
 */
export const createReader = (file: XmlFile): ElementReader => {
	const byId = new Map<string, Element>();
	const defaults = new Set<string>();

	for (const element of file.root.getElementsByTagName('*')) {
		const id = element.getAttribute('id');
		const other = element.getAttribute('default');

		if (id !== null && !byId.has(id)) byId.set(id, element);
		if (other !== null) defaults.add(other);
	}

	const find = (reference: string | null | undefined) => {
		const id = reference?.trim();

		if (!id) return;

		return byId.get(id) ?? byId.get(id.slice(id.indexOf(':') + 1));
	};

	const made = new Map<Element, string>();
	const taken = new Set<string>();
	/** What tells an element with no id: two of a line are not the same. */
	const madeId = (element: Element) => {
		const known = made.get(element);

		if (known !== undefined) return known;

		const first = `${element.localName}@${file.lineOf(element) ?? ''}`;
		let id = first;

		for (let count = 2; taken.has(id); count += 1) id = `${first}-${count}`;

		taken.add(id);
		made.set(element, id);

		return id;
	};
	const idOf = (element: Element) =>
		element.getAttribute('id') ?? madeId(element);

	const nameOf = (element: Element): string => {
		const own = element.getAttribute('name')?.trim();
		const state = childOf(element, 'dataState')?.getAttribute('name');
		const suffix = state ? `\n[${state}]` : '';

		if (own) return own + suffix;

		if (element.localName === 'textAnnotation')
			return childOf(element, 'text')?.textContent.trim() ?? '';

		const named =
			element.getAttribute('processRef') ??
			element.getAttribute('dataObjectRef') ??
			element.getAttribute('dataStoreRef') ??
			element.getAttribute('categoryValueRef');
		const other = find(named);

		return (
			(other?.getAttribute('name') ??
				other?.getAttribute('value') ??
				'') + suffix
		).trim();
	};

	// what a reference points at, by its name: `Payment refused (Error_1)`
	const sayReference = (value: string) => {
		const other = find(value);
		const said = [
			other?.getAttribute('name'),
			...CODES.map((code) => other?.getAttribute(code)),
		].filter(Boolean);

		return said.length > 0 ? `${said.join(' · ')} (${value})` : value;
	};

	const tagOf = (element: Element) =>
		element.namespaceURI?.includes('omg.org/spec/BPMN')
			? element.localName
			: element.tagName;

	const attributesOf = (element: Element) =>
		[...element.attributes]
			.filter(
				({ name, prefix }) =>
					name !== 'xmlns' &&
					prefix !== 'xmlns' &&
					prefix !== 'xsi' &&
					!DRAWN.has(name),
			)
			.map(({ name, value }) => ({
				name,
				value: name.endsWith('Ref') ? sayReference(value) : value,
			}));

	// one element of the detail, and those inside of it, each as a property of its own
	const tell = (element: Element, into: BpmnProperty[], depth = 0) => {
		if (depth > MAX_DEPTH || into.length >= MAX_PROPERTIES) return;

		const inside = [...element.children];
		const naming = NAMING.find((name) => element.hasAttribute(name));
		const label = naming && element.getAttribute(naming);
		const attributes = attributesOf(element).filter(
			({ name }) => name !== naming,
		);
		const text = inside.length > 0 ? '' : clip(element.textContent);
		const lines =
			attributes.length === 1 && attributes[0].name === 'value'
				? [attributes[0].value]
				: attributes.map(({ name, value }) => `${name}: ${value}`);
		const value = [
			...lines,
			element.localName.endsWith('Ref') ? sayReference(text) : text,
		]
			.filter(Boolean)
			.join('\n');

		if (value !== '')
			into.push({
				name: label ? `${tagOf(element)} ${label}` : tagOf(element),
				value: clip(value),
			});
		else if (label) into.push({ name: tagOf(element), value: clip(label) });
		// what a tool marks an element with may say it all by being there
		else if (
			inside.length === 0 &&
			element.prefix &&
			tagOf(element) !== element.localName
		)
			into.push({ name: tagOf(element), value: '✓' });

		for (const child of inside) tell(child, into, depth + 1);
	};

	const readDetail = (element: Element): BpmnDetail => {
		const properties: BpmnProperty[] = attributesOf(element).map(
			({ name, value }) => ({ name, value: clip(value) }),
		);
		const documentation = childrenOf(element, 'documentation')
			.map(({ textContent }) => textContent.trim())
			.filter(Boolean);

		for (const child of element.children) {
			if (DRAWN.has(child.localName) || typeOf(child)) continue;

			if (child.localName === 'extensionElements')
				for (const extension of child.children)
					tell(extension, properties);
			else tell(child, properties);
		}

		// a pool is looked at to know its process
		const process =
			element.localName === 'participant'
				? find(element.getAttribute('processRef'))
				: undefined;
		const inner = process && readDetail(process);

		if (inner) properties.push(...inner.properties);
		if (inner?.documentation) documentation.push(inner.documentation);

		return {
			line: file.lineOf(element),
			properties: properties.slice(0, MAX_PROPERTIES),
			...(documentation.length > 0 && {
				documentation: clip(documentation.join('\n\n')),
			}),
		};
	};

	const readTrigger = (element: Element): BpmnTrigger | undefined => {
		const definitions = [...element.children]
			.map((child) =>
				child.localName === 'eventDefinitionRef'
					? find(child.textContent)
					: child,
			)
			.filter((child) => child?.localName.endsWith('EventDefinition'));

		if (definitions.length > 1)
			return element.getAttribute('parallelMultiple') === 'true'
				? 'parallelMultiple'
				: 'multiple';

		return definitions[0] && TRIGGERS[definitions[0].localName];
	};

	const readMarkers = (element: Element, type: BpmnNodeType) => {
		const markers: BpmnMarker[] = [];
		const many = childOf(element, 'multiInstanceLoopCharacteristics');
		const isCollection =
			element.getAttribute('isCollection') ??
			find(element.getAttribute('dataObjectRef'))?.getAttribute(
				'isCollection',
			);

		if (childOf(element, 'standardLoopCharacteristics'))
			markers.push('loop');
		if (many)
			markers.push(
				many.getAttribute('isSequential') === 'true'
					? 'sequential'
					: 'parallel',
			);
		if (
			isCollection === 'true' ||
			childOf(element, 'participantMultiplicity')
		)
			markers.push('parallel');
		if (element.getAttribute('isForCompensation') === 'true')
			markers.push('compensation');
		if (type === 'adHocSubProcess') markers.push('adHoc');

		return markers;
	};

	return {
		find,
		idOf,
		nameOf,
		readEdge: (element) => {
			const type = typeOf(element);

			if (
				type !== 'association' &&
				type !== 'dataAssociation' &&
				type !== 'messageFlow' &&
				type !== 'sequenceFlow'
			)
				return;

			// what brings data to an activity is inside of it, and names only its other end
			const owner =
				type === 'dataAssociation' ? element.parentElement : undefined;
			const isInput = element.localName === 'dataInputAssociation';
			const end = (name: string) =>
				element.getAttribute(name) ??
				childOf(element, name)?.textContent;
			const source = owner && !isInput ? owner : find(end('sourceRef'));
			const target = owner && isInput ? owner : find(end('targetRef'));
			const sourceType = source && typeOf(source);
			const direction = element.getAttribute('associationDirection');
			const id = idOf(element);

			return {
				id,
				detail: readDetail(element),
				isDefault: defaults.has(id),
				name: nameOf(element),
				source: source && idOf(source),
				target: target && idOf(target),
				type,
				isConditional:
					type === 'sequenceFlow' &&
					childOf(element, 'conditionExpression') !== undefined &&
					!sourceType?.endsWith('Gateway'),
				...((type === 'dataAssociation' || direction === 'One') && {
					heads: 'end',
				}),
				...(direction === 'Both' && { heads: 'both' }),
			};
		},
		readNode: (element) => {
			const type = typeOf(element);

			if (type === undefined || isEdgeType(type)) return;

			const node = type as BpmnNodeType;
			const isEvent = node.endsWith('Event');

			return {
				id: idOf(element),
				detail: readDetail(element),
				markers: readMarkers(element, node),
				name: nameOf(element),
				type: node,
				...(isEvent && {
					trigger: readTrigger(element),
					isNonInterrupting:
						element.getAttribute('cancelActivity') === 'false' ||
						(node === 'startEvent' &&
							element.getAttribute('isInterrupting') === 'false'),
				}),
				...(element.getAttribute('instantiate') === 'true' &&
					node === 'eventGateway' && { isStarting: true }),
			};
		},
	};
};
