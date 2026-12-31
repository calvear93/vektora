import { type BpmnTrigger, type BpmnType } from './bpmn.types.ts';

/** What the BPMN viewer says, in the language of the person. */
export interface BpmnLabels {
	/** Said when the text cannot be read, with the reason. */
	invalid: (reason: string) => string;
	/** Names the choice of a diagram, for a file with several. */
	choose: string;
	/** The name of the drawing, for who cannot see it. */
	diagram: string;
	/** Said when there is nothing to draw in the file. */
	empty: string;
	/** The field that looks for a node by its name. */
	find: string;
	findNext: string;
	findPrevious: string;
	/** Said when the file has no places of its own: they were worked out here. */
	placed: string;
	/** What an event waits for, or makes happen. */
	triggers: Record<BpmnTrigger, string>;
	/** What each kind of node or edge is called. */
	types: Record<BpmnType, string>;
	/** What is told of the node or the flow that was chosen. */
	detail: {
		id: string;
		close: string;
		documentation: string;
		incoming: string;
		/** Said of an event that does not stop what it happens in. */
		nonInterrupting: string;
		/** Shows the inside of a sub-process, in its own diagram. */
		open: string;
		outgoing: string;
		properties: string;
		/** Goes to where it is written. */
		showSource: string;
		/** Names the panel, for who cannot see it. */
		title: string;
		/** Names what has no name in the file. */
		unnamed: string;
	};
	/** The reasons a text cannot be read. */
	problems: {
		/** It is XML of something else. */
		notBpmn: string;
		/** It has a `<!DOCTYPE`, which is not read. */
		doctype: (line: number) => string;
		/** It is not well formed: the words of the parser, and the line when it gives it. */
		syntax: (message: string, line?: number) => string;
		/** It has more than this many characters. */
		tooLarge: (limit: number) => string;
		/** It has more than this many elements. */
		tooMany: (limit: number) => string;
	};
	/** Goes back to the diagram a sub-process is in, by its name. */
	back: (diagram: string) => string;
	/** Which match is on show, from 1, of how many: `0, 0` for none. */
	findCount: (at: number, all: number) => string;
	/** Said when there is more in the file than what is drawn. */
	left: (count: number) => string;
}
