import {
	type KernelOutput,
	type KernelRuntime,
} from '../../../ipc/ipc.model.ts';
import { sha256 } from '../http/sha256.ts';
import { settleText } from './ansi.model.ts';
import { type Json, type JsonObject, textOf } from './notebook.json.ts';
import {
	cellLanguage,
	kindOf,
	linesOf,
	type Notebook,
	sourceOf,
} from './notebook.model.ts';

/** What runs the cells of a language, and how. */
interface Runner {
	runtime: KernelRuntime;
	/** Whether its types are taken out first. */
	typescript?: boolean;
}

/** The languages whose cells can be run here. The others are only read and written. */
const RUNNERS: Readonly<Partial<Record<string, Runner>>> = {
	javascript: { runtime: 'node' },
	python: { runtime: 'python' },
	typescript: { runtime: 'node', typescript: true },
};

/**
 * What runs the cells of a language.
 *
 * @param language - its name, in lower case
 *
 * @returns the runner; nothing when they are not run here
 */
export const runnerOf = (language: string) => RUNNERS[language];

/** What a cell has given so far. */
export interface Given {
	/** Whether what comes next takes the place of what there is. */
	isStale: boolean;
	outputs: readonly JsonObject[];
}

/** What a cell that has just started has given. */
export const NOTHING_GIVEN: Given = { isStale: false, outputs: [] };

const outputOf = (
	message: Exclude<KernelOutput, { type: 'clear' }>,
	count: number,
): JsonObject => {
	switch (message.type) {
		case 'display':
			return {
				data: message.data as JsonObject,
				metadata: {},
				output_type: 'display_data',
			};
		case 'error':
			return {
				ename: message.ename,
				evalue: message.evalue,
				output_type: 'error',
				traceback: message.traceback,
			};
		case 'result':
			return {
				data: message.data as JsonObject,
				execution_count: count,
				metadata: {},
				output_type: 'execute_result',
			};
		default:
			return {
				name: message.name,
				output_type: 'stream',
				text: message.text,
			};
	}
};

/**
 * Adds what a cell gives to what it gave.
 *
 * @param given - what it gave
 * @param messages - what its program says, in order
 * @param count - which run it is
 *
 * @returns what it has given
 */
export const addGiven = (
	given: Given,
	messages: readonly KernelOutput[],
	count: number,
): Given => {
	let { isStale } = given;
	let outputs = [...given.outputs];

	for (const message of messages) {
		if (message.type === 'clear') {
			if (message.wait) isStale = true;
			else outputs = [];
			continue;
		}

		if (isStale) {
			outputs = [];
			isStale = false;
		}

		const last = outputs.at(-1);

		// what is printed in a row is one output
		if (
			message.type === 'stream' &&
			last?.output_type === 'stream' &&
			last.name === message.name
		)
			outputs[outputs.length - 1] = {
				...last,
				text: textOf(last.text) + message.text,
			};
		else outputs.push(outputOf(message, count));
	}

	return { isStale, outputs };
};

/** Whether a kind of data is a text, which a notebook keeps by its lines. */
const isText = (kind: string) =>
	kind.startsWith('text/') || kind === 'image/svg+xml';

/**
 * What a cell gave as the file of a notebook keeps it: its texts by their lines, and a
 * line that was written over as it was left.
 *
 * @param outputs - what it gave
 *
 * @returns what is kept
 */
export const asKept = (outputs: readonly JsonObject[]): JsonObject[] =>
	outputs.map((output) => {
		if (output.output_type === 'stream')
			return {
				...output,
				text: linesOf(settleText(textOf(output.text))),
			};
		if (typeof output.data !== 'object' || output.data === null)
			return output;

		return {
			...output,
			data: Object.fromEntries(
				Object.entries(output.data as JsonObject).map(
					([kind, said]): [string, Json | undefined] => [
						kind,
						isText(kind) && typeof said === 'string'
							? linesOf(said)
							: said,
					],
				),
			),
		};
	});

/** The marks of the notebooks whose cells may run, by their paths. */
export type TrustedNotebooks = Readonly<Partial<Record<string, string>>>;

/** The marks that were worked out, by their notebooks. */
const marks = new WeakMap<Notebook, string | null>();

/**
 * What tells the code of a notebook from any other. What its cells gave, and its texts,
 * do not run: they are not of it.
 *
 * @param notebook - the notebook
 *
 * @returns a mark; nothing when it has no code
 */
export const codeMark = (notebook: Notebook) => {
	const known = marks.get(notebook);

	// a notebook is never changed, it is made again: its mark is worked out once, not
	// at every letter for the one before and again for the one after
	if (known !== undefined) return known;

	const code = notebook.cells
		.filter((cell) => kindOf(cell) === 'code' && sourceOf(cell).trim())
		.map((cell) => [cellLanguage(notebook, cell), sourceOf(cell)]);
	const mark = code.length > 0 ? sha256(JSON.stringify(code)) : null;

	marks.set(notebook, mark);

	return mark;
};

/**
 * Whether the cells of a notebook may run with no question.
 *
 * @param trusted - what is trusted
 * @param path - the notebook
 * @param notebook - what it says
 *
 * @returns whether it has no code, or says what was trusted
 */
export const isNotebookTrusted = (
	trusted: TrustedNotebooks,
	path: string,
	notebook: Notebook,
) => {
	const mark = codeMark(notebook);

	return mark === null || trusted[path] === mark;
};
