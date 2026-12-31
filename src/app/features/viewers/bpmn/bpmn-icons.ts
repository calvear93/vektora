import {
	type BpmnMarker,
	type BpmnNodeType,
	type BpmnTrigger,
} from './bpmn.types.ts';

/** A drawing on a grid of 24: its lines, what of it is filled, and what is cut out of that. */
export interface Glyph {
	solid?: string;
	cut?: string;
	line?: string;
}

const ENVELOPE = 'M3 6.5h18v11.5H3z';
const FLAP = 'M3 6.5l9 6.5 9-6.5';
const BOLT = 'M5 19.5 9.6 6.2l4.7 6.3L19 4.5l-4.4 13.6-4.8-6.4z';
const RISE = 'M12 4l6.2 15.5L12 14l-6.2 5.5z';
const TRIANGLE = 'M12 4.5l8 14H4z';
const BACK = 'M11.5 6.5v11L4 12zM19.5 6.5v11L12 12z';
const ARROW = 'M4 9.6h9V5.2l7.5 6.8-7.5 6.8v-4.4H4z';
const CROSS =
	'M7 4.8 12 9.8l5-5L19.2 7l-5 5 5 5-2.2 2.2-5-5-5 5L4.8 17l5-5-5-5z';
const PENTAGON = 'M12 3.8l8.4 6.1-3.2 9.8H6.8L3.6 9.9z';
const PLUS = 'M9.8 4h4.4v5.8H20v4.4h-5.8V20H9.8v-5.8H4V9.8h5.8z';

/** What each event waits for, or makes happen. */
export const TRIGGER_GLYPHS: Record<
	BpmnTrigger,
	{ caught: Glyph; thrown: Glyph }
> = {
	cancel: { caught: { line: CROSS }, thrown: { solid: CROSS } },
	compensation: { caught: { line: BACK }, thrown: { solid: BACK } },
	error: { caught: { line: BOLT }, thrown: { solid: BOLT } },
	escalation: { caught: { line: RISE }, thrown: { solid: RISE } },
	link: { caught: { line: ARROW }, thrown: { solid: ARROW } },
	multiple: { caught: { line: PENTAGON }, thrown: { solid: PENTAGON } },
	parallelMultiple: { caught: { line: PLUS }, thrown: { solid: PLUS } },
	signal: { caught: { line: TRIANGLE }, thrown: { solid: TRIANGLE } },
	conditional: {
		caught: { line: 'M6 4.5h12v15H6zM9 8.5h6M9 12h6M9 15.5h6' },
		thrown: { line: 'M6 4.5h12v15H6zM9 8.5h6M9 12h6M9 15.5h6' },
	},
	message: {
		caught: { line: `${ENVELOPE}${FLAP}` },
		thrown: { solid: ENVELOPE, cut: FLAP },
	},
	terminate: {
		caught: { solid: 'M3.5 12a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0-17 0' },
		thrown: { solid: 'M3.5 12a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0-17 0' },
	},
	timer: {
		caught: {
			line: 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M12 6.5V12l3.8 2.2',
		},
		thrown: {
			line: 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M12 6.5V12l3.8 2.2',
		},
	},
};

/** What does each kind of task: the icons of the kit (lucide, ISC), as one line. */
export const TASK_GLYPHS: Partial<Record<BpmnNodeType, Glyph>> = {
	businessRuleTask: {
		line: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM3 9.3h18M3 14.6h18M9 9.3V20',
	},
	manualTask: {
		line: 'M18 11V6a2 2 0 0 0-4 0M14 10V4a2 2 0 0 0-4 0v2M10 10.5V6a2 2 0 0 0-4 0v8M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15',
	},
	receiveTask: {
		line: 'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM2.5 6.5l9.5 6.5 9.5-6.5',
	},
	scriptTask: {
		line: 'M15 12h-5M15 8h-5M19 17V5a2 2 0 0 0-2-2H4M8 21h12a2 2 0 0 0 2-2v-1a1 1 0 0 0-1-1H11a1 1 0 0 0-1 1v1a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v2a1 1 0 0 0 1 1h3',
	},
	sendTask: {
		solid: 'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z',
		cut: 'M2.5 6.5l9.5 6.5 9.5-6.5',
	},
	serviceTask: {
		line: 'M9.671 4.136a2.34 2.34 0 0 1 4.659 0a2.34 2.34 0 0 0 3.319 1.915a2.34 2.34 0 0 1 2.33 4.033a2.34 2.34 0 0 0 0 3.831a2.34 2.34 0 0 1-2.33 4.033a2.34 2.34 0 0 0-3.319 1.915a2.34 2.34 0 0 1-4.659 0a2.34 2.34 0 0 0-3.32-1.915a2.34 2.34 0 0 1-2.33-4.033a2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
	},
	userTask: {
		line: 'M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2M8 7a4 4 0 1 0 8 0a4 4 0 1 0-8 0',
	},
};

/** How each kind of gateway chooses. */
export const GATEWAY_GLYPHS: Partial<Record<BpmnNodeType, Glyph>> = {
	exclusiveGateway: { line: 'M7 6.5l10 11M17 6.5l-10 11' },
	inclusiveGateway: { line: 'M4.5 12a7.5 7.5 0 1 0 15 0a7.5 7.5 0 1 0-15 0' },
	parallelGateway: { line: 'M12 4.5v15M4.5 12h15' },
	complexGateway: {
		line: 'M12 4.5v15M4.5 12h15M6.7 6.7l10.6 10.6M17.3 6.7 6.7 17.3',
	},
	eventGateway: {
		line: 'M2.5 12a9.5 9.5 0 1 0 19 0a9.5 9.5 0 1 0-19 0M5 12a7 7 0 1 0 14 0a7 7 0 1 0-14 0M12 8.2l3.7 2.7-1.4 4.3H9.7l-1.4-4.3z',
	},
};

/** The gateway of events a process begins with: with one circle. */
export const STARTING_GATEWAY: Glyph = {
	line: 'M2.5 12a9.5 9.5 0 1 0 19 0a9.5 9.5 0 1 0-19 0M12 7l4.8 3.5-1.8 5.6H9l-1.8-5.6z',
};

/** How an activity is repeated, and whether there is more in it. */
export const MARKER_GLYPHS: Record<BpmnMarker, Glyph> = {
	adHoc: { line: 'M4 14.5c2-6 5.5-6 8-2.5s6 3.5 8-2.5' },
	collapsed: { line: 'M3.5 3.5h17v17h-17zM12 7.5v9M7.5 12h9' },
	compensation: { line: BACK },
	loop: { line: 'M9 19.2A8 8 0 1 1 15 19.2M9 19.2V14.5M9 19.2H4.3' },
	parallel: { line: 'M6.5 5v14M12 5v14M17.5 5v14' },
	sequential: { line: 'M5 6.5h14M5 12h14M5 17.5h14' },
};
