// @vitest-environment jsdom
import { describe, expect, test } from 'vitest';
import { bpmn, diagram, flow, line, shape } from './bpmn.fixture.ts';
import { MAX_NODES, readBpmn } from './bpmn.model.ts';
import { type BpmnDiagram } from './bpmn.types.ts';
import { MAX_ELEMENTS, MAX_LENGTH, readTags } from './bpmn.xml.ts';

const diagramsOf = (text: string): BpmnDiagram[] => {
	const read = readBpmn(text);

	if ('problem' in read) throw new Error(JSON.stringify(read.problem));

	return read.diagrams;
};

const drawn = (text: string) => {
	const [first] = diagramsOf(text);
	const nodes = new Map(first.nodes.map((node) => [node.id, node]));
	const edges = new Map(first.edges.map((edge) => [edge.id, edge]));

	return {
		diagram: first,
		edge: (id: string) => edges.get(id)!,
		node: (id: string) => nodes.get(id)!,
	};
};

/** Some elements in a process, each drawn in a place of its own. */
const process = (elements: string, attributes: Record<string, string> = {}) => {
	const ids = [...elements.matchAll(/<\w+ id="(?<id>\w+)"/gu)].map(
		({ groups }) => groups!.id,
	);

	return bpmn(
		`<process id="P">${elements}</process>${diagram(
			'P',
			ids
				.map((id, index) =>
					shape(id, [index * 200, 0, 100, 80], attributes[id]),
				)
				.join(''),
		)}`,
	);
};

const problemOf = (text: string) => {
	const read = readBpmn(text);

	return 'problem' in read ? read.problem : undefined;
};

describe('readBpmn', () => {
	test('reads the places the file gives, whatever its prefixes', () => {
		const text = `<x:definitions xmlns:x="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:y="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:z="z">
			<x:process id="P">
				<x:startEvent id="S" name="Begin" />
				<x:userTask id="T" name="Approve" />
				<x:sequenceFlow id="F" name="go" sourceRef="S" targetRef="T" />
			</x:process>
			<y:BPMNDiagram id="D" name="Main"><y:BPMNPlane bpmnElement="x:P">
				<y:BPMNShape bpmnElement="x:S"><z:Bounds x="10" y="20" width="36" height="36" /><y:BPMNLabel><z:Bounds x="0" y="60" width="56" height="14" /></y:BPMNLabel></y:BPMNShape>
				<y:BPMNShape bpmnElement="T"><z:Bounds x="100" y="-2" width="100" height="80" /></y:BPMNShape>
				<y:BPMNEdge bpmnElement="F"><z:waypoint x="46" y="38" /><z:waypoint x="100" y="38" /></y:BPMNEdge>
			</y:BPMNPlane></y:BPMNDiagram>
		</x:definitions>`;
		const { diagram: read, edge, node } = drawn(text);

		expect(read.name).toBe('Main');
		expect(read.isPlaced).toBeUndefined();
		expect(node('S')).toMatchObject({
			bounds: { height: 36, width: 36, x: 10, y: 20 },
			detail: { line: 3 },
			name: 'Begin',
			type: 'startEvent',
		});
		// the lines of its name are laid out again, from the same middle and top
		expect(node('S').label?.y).toBe(60);
		expect(node('S').label!.x + node('S').label!.width / 2).toBeCloseTo(
			28,
			0,
		);
		expect(node('T')).toMatchObject({
			detail: { line: 4 },
			type: 'userTask',
		});
		expect(edge('F')).toMatchObject({
			name: 'go',
			source: 'S',
			target: 'T',
			points: [
				{ x: 46, y: 38 },
				{ x: 100, y: 38 },
			],
		});
		expect(edge('F').label).toBeDefined();
	});

	test('tells what each event waits for, and whether it interrupts', () => {
		const { node } = drawn(
			process(`
				<startEvent id="A"><messageEventDefinition /></startEvent>
				<startEvent id="B" isInterrupting="false"><timerEventDefinition><timeCycle>R3/PT10H</timeCycle></timerEventDefinition></startEvent>
				<task id="T" />
				<boundaryEvent id="C" attachedToRef="T" cancelActivity="false"><escalationEventDefinition /></boundaryEvent>
				<boundaryEvent id="D" attachedToRef="T"><errorEventDefinition errorRef="E1" /></boundaryEvent>
				<endEvent id="E"><terminateEventDefinition /></endEvent>
				<intermediateCatchEvent id="F"><timerEventDefinition /><signalEventDefinition /></intermediateCatchEvent>
				<startEvent id="G" parallelMultiple="true"><timerEventDefinition /><signalEventDefinition /></startEvent>
				<intermediateThrowEvent id="H"><compensateEventDefinition /></intermediateThrowEvent>
				<endEvent id="I" />`).replace(
				'</process>',
				'</process><error id="E1" name="Refused" errorCode="42" />',
			),
		);

		expect(node('A').trigger).toBe('message');
		expect(node('A').isNonInterrupting).toBe(false);
		expect(node('B')).toMatchObject({
			isNonInterrupting: true,
			trigger: 'timer',
		});
		expect(node('B').detail.properties).toContainEqual({
			name: 'timeCycle',
			value: 'R3/PT10H',
		});
		expect(node('C')).toMatchObject({
			isNonInterrupting: true,
			trigger: 'escalation',
		});
		expect(node('D')).toMatchObject({
			isNonInterrupting: false,
			trigger: 'error',
		});
		// what it refers to is told by its name and its code
		expect(node('D').detail.properties).toContainEqual({
			name: 'errorEventDefinition',
			value: 'errorRef: Refused · 42 (E1)',
		});
		expect(node('E').trigger).toBe('terminate');
		expect(node('F').trigger).toBe('multiple');
		expect(node('G').trigger).toBe('parallelMultiple');
		expect(node('H')).toMatchObject({
			trigger: 'compensation',
			type: 'throwEvent',
		});
		expect(node('I').trigger).toBeUndefined();
	});

	test('tells how an activity is repeated, and what kind of sub-process one is', () => {
		const { node } = drawn(
			process(
				`<task id="A" isForCompensation="true"><standardLoopCharacteristics /></task>
				<serviceTask id="B"><multiInstanceLoopCharacteristics /></serviceTask>
				<businessRuleTask id="C"><multiInstanceLoopCharacteristics isSequential="true" /></businessRuleTask>
				<subProcess id="D" />
				<subProcess id="E" triggeredByEvent="true" />
				<transaction id="F" />
				<adHocSubProcess id="G" />
				<callActivity id="H" calledElement="Other" />`,
				{ D: 'isExpanded="false"', E: 'isExpanded="true"' },
			),
		);

		expect(node('A').markers).toStrictEqual(['loop', 'compensation']);
		expect(node('B').markers).toStrictEqual(['parallel']);
		expect(node('C').markers).toStrictEqual(['sequential']);
		expect(node('D')).toMatchObject({
			isExpanded: false,
			markers: ['collapsed'],
			type: 'subProcess',
		});
		expect(node('E')).toMatchObject({
			isExpanded: true,
			markers: [],
			type: 'eventSubProcess',
		});
		expect(node('F').type).toBe('transaction');
		expect(node('G').markers).toStrictEqual(['adHoc', 'collapsed']);
		expect(node('H')).toMatchObject({ markers: [], type: 'callActivity' });
	});

	test('tells the gateways apart, and which flow is the default one', () => {
		const text = bpmn(
			`<process id="P">
				<task id="T" default="F2" />
				<exclusiveGateway id="X" /><inclusiveGateway id="I" /><parallelGateway id="A" />
				<eventBasedGateway id="E" instantiate="true" /><complexGateway id="C" />
				<sequenceFlow id="F1" sourceRef="T" targetRef="X"><conditionExpression>\${ok}</conditionExpression></sequenceFlow>
				<sequenceFlow id="F2" sourceRef="T" targetRef="I" />
				<sequenceFlow id="F3" sourceRef="X" targetRef="A"><conditionExpression>1 &lt; 2</conditionExpression></sequenceFlow>
			</process>${diagram(
				'P',
				[
					shape('T', [0, 0, 100, 80]),
					shape('X', [200, 0, 50, 50], 'isMarkerVisible="false"'),
					shape('I', [200, 100, 50, 50]),
					shape('A', [300, 0, 50, 50]),
					shape('E', [300, 100, 50, 50]),
					shape('C', [300, 200, 50, 50]),
					line('F1', [100, 40], [200, 25]),
					line('F2', [100, 40], [200, 125]),
					// with no points: it goes from one to the other
					line('F3'),
				].join(''),
			)}`,
		);
		const { diagram: read, edge, node } = drawn(text);

		expect(read.nodes.map(({ type }) => type)).toStrictEqual([
			'task',
			'exclusiveGateway',
			'inclusiveGateway',
			'parallelGateway',
			'eventGateway',
			'complexGateway',
		]);
		expect(node('X').isPlain).toBe(true);
		expect(node('E').isStarting).toBe(true);
		expect(edge('F1')).toMatchObject({
			isConditional: true,
			isDefault: false,
		});
		expect(edge('F2')).toMatchObject({
			isConditional: false,
			isDefault: true,
		});
		// what leaves a gateway has its condition told, not drawn
		expect(edge('F3').isConditional).toBe(false);
		expect(edge('F3').detail.properties).toStrictEqual([
			{ name: 'conditionExpression', value: '1 < 2' },
		]);
		expect(edge('F3').points).toStrictEqual([
			{ x: 250, y: 25 },
			{ x: 300, y: 25 },
		]);
	});

	test('reads pools and lanes, lying and standing, and the messages between them', () => {
		const text = bpmn(
			`<collaboration id="C">
				<participant id="A" name="Clinic" processRef="P" />
				<participant id="B" name="Patient" />
				<messageFlow id="M" sourceRef="T" targetRef="B" />
			</collaboration>
			<process id="P" isExecutable="true"><documentation>What the clinic does.</documentation>
				<laneSet><lane id="L" name="Desk"><flowNodeRef>T</flowNodeRef></lane></laneSet>
				<task id="T" />
			</process>${diagram(
				'C',
				[
					shape('A', [0, 0, 600, 200], 'isHorizontal="true"'),
					shape('L', [30, 0, 570, 200]),
					shape('B', [700, 0, 100, 600], 'isHorizontal="false"'),
					shape('T', [100, 50, 100, 80]),
					line('M', [200, 90], [700, 90]),
				].join(''),
			)}`,
		);
		const { edge, node } = drawn(text);

		expect(node('A')).toMatchObject({
			isExpanded: true,
			isVertical: false,
			type: 'pool',
			// what its process says is told of the pool
			detail: { documentation: 'What the clinic does.' },
		});
		expect(node('A').detail.properties).toContainEqual({
			name: 'isExecutable',
			value: 'true',
		});
		expect(node('B')).toMatchObject({
			isExpanded: false,
			isVertical: true,
		});
		expect(node('L')).toMatchObject({ name: 'Desk', type: 'lane' });
		expect(edge('M')).toMatchObject({
			source: 'T',
			target: 'B',
			type: 'messageFlow',
		});
	});

	test('reads data, notes, groups and what joins them', () => {
		const text = bpmn(
			`<category><categoryValue id="V" value="Billing" /></category>
			<process id="P">
				<dataObject id="O" isCollection="true" />
				<dataObjectReference id="R" name="Reports" dataObjectRef="O"><dataState name="signed" /></dataObjectReference>
				<dataStoreReference id="S" name="Records" />
				<task id="T"><dataInputAssociation id="I"><sourceRef>R</sourceRef><targetRef>x</targetRef></dataInputAssociation>
				<dataOutputAssociation id="U"><targetRef>S</targetRef></dataOutputAssociation></task>
				<textAnnotation id="N"><text>Only on
Mondays</text></textAnnotation>
				<association id="J" sourceRef="T" targetRef="N" associationDirection="Both" />
				<group id="G" categoryValueRef="V" />
			</process>${diagram(
				'P',
				[
					shape('R', [0, 0, 36, 50]),
					shape('S', [300, 0, 50, 50]),
					shape('T', [100, 0, 100, 80]),
					shape('N', [100, 200, 100, 30]),
					shape('G', [-20, -20, 500, 300]),
					line('I', [36, 25], [100, 25]),
					line('U', [200, 25], [300, 25]),
					line('J', [150, 80], [150, 200]),
				].join(''),
			)}`,
		);
		const { edge, node } = drawn(text);

		expect(node('R')).toMatchObject({
			markers: ['parallel'],
			name: 'Reports\n[signed]',
			type: 'dataObject',
		});
		expect(node('S').type).toBe('dataStore');
		expect(node('N')).toMatchObject({
			name: 'Only on\nMondays',
			type: 'annotation',
		});
		expect(node('G')).toMatchObject({ name: 'Billing', type: 'group' });
		expect(edge('I')).toMatchObject({
			heads: 'end',
			source: 'R',
			target: 'T',
			type: 'dataAssociation',
		});
		expect(edge('U')).toMatchObject({ source: 'T', target: 'S' });
		expect(edge('J').heads).toBe('both');
	});

	test('keeps what tools add as plain text', () => {
		const { node } = drawn(
			process(`<scriptTask id="A" scriptFormat="js" camunda:asyncBefore="true">
				<documentation>First.</documentation><documentation>&lt;img src=x onerror=alert(1)></documentation>
				<extensionElements>
					<camunda:properties><camunda:property name="priority" value="high" /></camunda:properties>
					<zeebe:taskDefinition type="charge" retries="3" />
					<zeebe:userTask />
				</extensionElements>
				<script><![CDATA[if (a < b) go();]]></script>
			</scriptTask>
			<userTask id="B" camunda:assignee="demo"><potentialOwner><resourceAssignmentExpression><formalExpression>nurses</formalExpression></resourceAssignmentExpression></potentialOwner></userTask>`),
		);

		expect(node('A').detail).toMatchObject({
			documentation: 'First.\n\n<img src=x onerror=alert(1)>',
			properties: [
				{ name: 'scriptFormat', value: 'js' },
				{ name: 'camunda:asyncBefore', value: 'true' },
				{ name: 'camunda:property priority', value: 'high' },
				{
					name: 'zeebe:taskDefinition',
					value: 'type: charge\nretries: 3',
				},
				{ name: 'zeebe:userTask', value: '✓' },
				{ name: 'script', value: 'if (a < b) go();' },
			],
		});
		expect(node('B').detail.properties).toStrictEqual([
			{ name: 'camunda:assignee', value: 'demo' },
			{ name: 'formalExpression', value: 'nurses' },
		]);
	});

	test('a closed sub-process opens its own diagram', () => {
		const [main, inside, called] = diagramsOf(
			bpmn(
				`<process id="P"><subProcess id="S" name="Prepare"><task id="T" /></subProcess><callActivity id="K" calledElement="Q" /></process>
				<process id="Q" name="Pay"><task id="U" /></process>
				${diagram('P', shape('S', [0, 0, 100, 80], 'isExpanded="false"') + shape('K', [200, 0, 100, 80]))}
				${diagram('S', shape('T', [0, 0, 100, 80]), 'id="D2"')}
				${diagram('Q', shape('U', [0, 0, 100, 80]), 'id="D3"')}`,
			),
		);

		expect(main.nodes[0].opens).toBe(inside.id);
		expect(main.nodes[1].opens).toBe(called.id);
		expect(inside).toMatchObject({ name: 'Prepare', parent: main.id });
		expect(called.name).toBe('Pay');
	});

	test('says why it cannot read a text, and in which line', () => {
		expect(
			problemOf(bpmn('<process id="P">\n<task id="T">\n</process>')),
		).toMatchObject({ kind: 'syntax', line: 5 });
		expect(problemOf('plain text')).toMatchObject({ kind: 'syntax' });
		expect(problemOf('<html><body /></html>')).toStrictEqual({
			kind: 'notBpmn',
		});
		expect(
			problemOf(
				'<definitions xmlns="http://schemas.xmlsoap.org/wsdl/"><types /></definitions>',
			),
		).toStrictEqual({ kind: 'notBpmn' });
	});

	test('does not read entities, nor what is too large', () => {
		expect(
			problemOf(
				'<?xml version="1.0"?>\n<!DOCTYPE d [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;">]>\n<definitions>&b;</definitions>',
			),
		).toStrictEqual({ kind: 'doctype', line: 2 });
		expect(problemOf(' '.repeat(MAX_LENGTH) + bpmn(''))).toStrictEqual({
			kind: 'tooLarge',
			limit: MAX_LENGTH,
		});
		expect(problemOf(bpmn('<a/>'.repeat(MAX_ELEMENTS)))).toStrictEqual({
			kind: 'tooMany',
			limit: MAX_ELEMENTS,
		});
	});

	test('has no diagram for a file with nothing to draw', () => {
		expect(diagramsOf('')).toStrictEqual([]);
		expect(diagramsOf(bpmn('<process id="P" />'))).toStrictEqual([]);
	});

	test('leaves out shapes of nothing, in no place, or drawn twice', () => {
		const { diagram: read } = drawn(
			bpmn(
				`<process id="P"><task id="T" /><task id="U" /></process>${diagram(
					'P',
					[
						shape('T', [0, 0, 100, 80]),
						shape('T', [500, 0, 100, 80]),
						shape('Gone', [0, 0, 100, 80]),
						shape('U', [Number.NaN, 0, 100, 80]),
						shape('U', [1e12, 0, 100, 80]),
						line('T', [0, 0], [1, 1]),
					].join(''),
				)}`,
			),
		);

		expect(
			read.nodes.map(({ bounds, id }) => [id, bounds.x]),
		).toStrictEqual([['T', 0]]);
		expect(read.edges).toStrictEqual([]);
	});

	test('draws up to a number of nodes, and says how many are left', () => {
		const ids = Array.from(
			{ length: MAX_NODES + 3 },
			(_, index) => `T${index}`,
		);
		const tasks = ids.map((id) => `<task id="${id}" />`).join('');
		const shapes = ids.map((id) => shape(id, [0, 0, 100, 80])).join('');
		const { diagram: read } = drawn(
			bpmn(`<process id="P">${tasks}</process>${diagram('P', shapes)}`),
		);

		expect(read.nodes).toHaveLength(MAX_NODES);
		expect(read.left).toBe(3);
	});
});

describe('a file that says nothing of places', () => {
	const SHOP = bpmn(`<collaboration id="C">
			<participant id="A" name="Buyer" processRef="Buy" />
			<participant id="B" name="Shop" processRef="Sell" />
			<messageFlow id="M" name="order" sourceRef="a2" targetRef="b1" />
		</collaboration>
		<process id="Buy"><startEvent id="a1" /><task id="a2" />${flow('af', 'a1', 'a2')}</process>
		<process id="Sell">
			<laneSet><lane id="L1" name="Sales"><flowNodeRef>b1</flowNodeRef><flowNodeRef>b2</flowNodeRef></lane>
			<lane id="L2" name="Store"><flowNodeRef>b3</flowNodeRef></lane></laneSet>
			<startEvent id="b1" name="Order comes" /><exclusiveGateway id="b2" name="In stock?" />
			<subProcess id="b3" name="Pack"><task id="c1" /><task id="c2" />${flow('cf', 'c1', 'c2')}</subProcess>
			<boundaryEvent id="b4" attachedToRef="b3" /><endEvent id="b5" />
			<textAnnotation id="n"><text>Every day</text></textAnnotation><association id="as" sourceRef="n" targetRef="b2" />
			${flow('f1', 'b1', 'b2')}${flow('f2', 'b2', 'b3', 'yes')}${flow('f3', 'b3', 'b2', 'again')}${flow('f4', 'b4', 'b5')}
		</process>`);

	const inside = (
		inner: { height: number; width: number; x: number; y: number },
		outer: { height: number; width: number; x: number; y: number },
	) =>
		inner.x >= outer.x &&
		inner.y >= outer.y &&
		inner.x + inner.width <= outer.x + outer.width &&
		inner.y + inner.height <= outer.y + outer.height;

	test('is placed here, each thing inside of what it belongs to', () => {
		const { diagram: read, edge, node } = drawn(SHOP);

		expect(read.isPlaced).toBe(true);
		expect(inside(node('b3').bounds, node('L2').bounds)).toBe(true);
		expect(inside(node('b1').bounds, node('L1').bounds)).toBe(true);
		expect(inside(node('L1').bounds, node('B').bounds)).toBe(true);
		expect(inside(node('c2').bounds, node('b3').bounds)).toBe(true);
		expect(node('b3').isExpanded).toBe(true);
		// the pools are as wide as each other, one under the other
		expect(node('A').bounds.width).toBe(node('B').bounds.width);
		expect(node('B').bounds.y).toBeGreaterThan(
			node('A').bounds.y + node('A').bounds.height,
		);
		// the event is on the lower edge of what it belongs to
		expect(node('b4').bounds.y + 18).toBe(
			node('b3').bounds.y + node('b3').bounds.height,
		);
		expect(read.edges.map(({ id }) => id).toSorted()).toStrictEqual([
			'M',
			'af',
			'as',
			'cf',
			'f1',
			'f2',
			'f3',
			'f4',
		]);
		expect(edge('f2').label).toBeDefined();
	});

	test('goes from left to right, with nothing over anything else', () => {
		const { diagram: read, edge, node } = drawn(SHOP);
		const leaves = read.nodes.filter(
			({ type }) =>
				!['boundaryEvent', 'lane', 'pool', 'subProcess'].includes(type),
		);
		const over = leaves.flatMap((a, index) =>
			leaves
				.slice(index + 1)
				.filter(
					(b) =>
						a.bounds.x < b.bounds.x + b.bounds.width &&
						b.bounds.x < a.bounds.x + a.bounds.width &&
						a.bounds.y < b.bounds.y + b.bounds.height &&
						b.bounds.y < a.bounds.y + a.bounds.height,
				)
				.map((b) => `${a.id} ${b.id}`),
		);

		expect(over).toStrictEqual([]);
		expect(node('b1').bounds.x).toBeLessThan(node('b2').bounds.x);
		expect(node('b2').bounds.x).toBeLessThan(node('b3').bounds.x);
		// what goes back comes to its target from the left too, by under everything
		expect(edge('f3').points.at(-1)?.x).toBe(node('b2').bounds.x);
		expect(
			Math.max(...edge('f3').points.map(({ y }) => y)),
		).toBeGreaterThan(node('b3').bounds.y + node('b3').bounds.height);
	});

	test('is drawn too when its diagram is empty, and always the same', () => {
		const { diagram: read } = drawn(
			bpmn(
				`<process id="P"><task id="T" /></process>${diagram('P', '')}`,
			),
		);

		expect(read.nodes.map(({ id }) => id)).toStrictEqual(['T']);
		expect(diagramsOf(SHOP)).toStrictEqual(diagramsOf(SHOP));
	});

	test('does not freeze with a long flow that goes back at each step', () => {
		const steps = Array.from({ length: 1500 }, (_, index) => index);
		const written = steps.map((step) =>
			[
				`<task id="t${step}" />`,
				flow(`f${step}`, `t${step}`, `t${step + 1}`),
				flow(`g${step}`, `t${step}`, `t${Math.floor(step / 2)}`),
				flow(`h${step}`, 't0', `t${step}`),
			].join(''),
		);
		const { diagram: read } = drawn(
			bpmn(`<process id="P">${written.join('')}</process>`),
		);

		expect(read.nodes).toHaveLength(1500);
	});
});

describe('readTags', () => {
	test('gives the line of each tag, past what only looks like one', () => {
		const text = `<?xml version="1.0"?>
<!-- <a> -->
<b c="1 > 0"
   d='<'>
<![CDATA[ <e> ]]>
<f/></b>`;

		expect(readTags(text)).toStrictEqual({
			doctype: undefined,
			lines: [3, 6],
		});
	});
});

test('elements with no id in one line are not taken for the same', () => {
	const [first] = diagramsOf(
		bpmn('<process id="P"><task name="a"/><task name="b"/></process>'),
	);
	const ids = first.nodes.map(({ id }) => id);

	expect(ids.length).toBeGreaterThan(1);
	expect(new Set(ids).size).toBe(ids.length);
});
