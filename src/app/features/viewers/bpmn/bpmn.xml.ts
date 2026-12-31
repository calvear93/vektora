/** The longest text that is read, in characters. */
export const MAX_LENGTH = 5_000_000;

/** The most elements the XML of a file may have. */
export const MAX_ELEMENTS = 150_000;

/** Why a text is not drawn. */
export type BpmnProblem =
	/** It is XML, of something else. */
	| { kind: 'notBpmn' }
	/** It is not well formed: what the parser says, in its words. */
	| { kind: 'syntax'; message: string; line?: number }
	/** It declares entities of its own: no BPMN does, and they can be made to never end. */
	| { kind: 'doctype'; line: number }
	/** It is longer than what is read, in characters. */
	| { kind: 'tooLarge'; limit: number }
	/** It has more elements than what is read. */
	| { kind: 'tooMany'; limit: number };

/** An XML that was read: its root, and the line each of its elements begins at. */
export interface XmlFile {
	root: Element;
	lineOf: (element: Element) => number | undefined;
}

/** The mark some editors begin a file with: a parser takes it for text. */
const MARK = String.fromCodePoint(65_279);

interface Tags {
	/** The line of each start tag, in the order they are written. */
	lines: number[];
	/** The line of the `<!DOCTYPE`, when there is one. */
	doctype?: number;
}

// what is not an element, by how it begins and ends
const ASIDES: [opens: string, closes: string][] = [
	['<!--', '-->'],
	['<![CDATA[', ']]>'],
	['<?', '?>'],
	['</', '>'],
];

// where a start tag ends: a `>` inside of a quoted value does not end it
const tagEnd = (text: string, from: number) => {
	let quote = '';

	for (let index = from; index < text.length; index++) {
		const character = text[index];

		if (quote !== '') {
			if (character === quote) quote = '';
		} else if (character === '"' || character === "'") quote = character;
		else if (character === '>') return index;
	}

	return text.length;
};

/**
 * The start tags of an XML text, one after the other: a parser of the browser gives the
 * elements in that same order, but not the line of any.
 *
 * @param text - the XML
 * @param most - how many are read at most
 *
 * @returns the line of each tag, counted from 1, and the one of the doctype
 */
export const readTags = (text: string, most = MAX_ELEMENTS): Tags => {
	const lines: number[] = [];
	let doctype: number | undefined;
	let line = 1;
	/** Where the line ends: looked for once for each line, however many tags it has. */
	let lineEnd = text.indexOf('\n');
	let index = text.indexOf('<');

	const lineAt = (place: number) => {
		while (lineEnd !== -1 && lineEnd < place) {
			line++;
			lineEnd = text.indexOf('\n', lineEnd + 1);
		}

		return line;
	};

	while (index !== -1 && lines.length <= most) {
		const start = index;
		const aside = ASIDES.find(([opens]) => text.startsWith(opens, start));

		if (aside) {
			const end = text.indexOf(aside[1], start + aside[0].length);

			if (end === -1) break;

			index = text.indexOf('<', end + aside[1].length);
			continue;
		}

		if (text.startsWith('<!', start)) doctype ??= lineAt(start);
		else lines.push(lineAt(start));

		index = text.indexOf('<', tagEnd(text, start + 1));
	}

	return { doctype, lines };
};

/** What is said of a broken text when the parser does not say it in a known way. */
const parserNotes = [
	// Chromium and WebKit
	/error on line (?<line>\d+) at column \d+: *(?<message>[^\n]+)/u,
	// Firefox
	/^XML Parsing Error: (?<message>[^\n]+)\n[\s\S]*?Line Number (?<line>\d+)/u,
	// the parser of the tests
	/^(?<line>\d+):\d+: *(?<message>[^\n]+)/u,
];

const readFault = (text: string): BpmnProblem => {
	for (const note of parserNotes) {
		const groups = note.exec(text)?.groups;

		if (groups)
			return {
				kind: 'syntax',
				line: Number(groups.line),
				// what the parser draws after it, in the same element, is not of it
				message: groups.message
					.replace(/Below is a rendering.*/u, '')
					.trim(),
			};
	}

	return { kind: 'syntax', message: text.trim().split('\n')[0] };
};

/**
 * Reads an XML text. What could make it never end is turned down before the parser sees
 * it: a text or a tree that is too large, and entities of its own.
 *
 * @param text - the XML
 *
 * @returns the file that was read, or why it was not
 */
export const readXml = (text: string): BpmnProblem | XmlFile => {
	if (text.length > MAX_LENGTH)
		return { kind: 'tooLarge', limit: MAX_LENGTH };

	const source = text.startsWith(MARK) ? text.slice(1) : text;
	const { doctype, lines } = readTags(source);

	if (doctype !== undefined) return { kind: 'doctype', line: doctype };
	if (lines.length > MAX_ELEMENTS)
		return { kind: 'tooMany', limit: MAX_ELEMENTS };

	const document = new DOMParser().parseFromString(source, 'text/xml');
	const [fault] = document.getElementsByTagName('parsererror');

	if (fault) return readFault(fault.textContent);

	const elements = [...document.getElementsByTagName('*')];
	const places = new Map(
		elements.map((element, index) => [element, lines[index]]),
	);

	return {
		root: document.documentElement,
		lineOf: (element) => places.get(element),
	};
};
