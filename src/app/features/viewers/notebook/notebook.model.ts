import { byName } from '../languages/languages.table.ts';
import {
	type Json,
	type JsonObject,
	objectOf,
	plain,
	readJson,
	textOf,
} from './notebook.json.ts';

/*
 * A Jupyter notebook (nbformat 4): its cells, and what running them gave. Nothing here
 * changes a notebook: each change gives another one, that shares what did not change.
 */

export type CellKind = 'code' | 'markdown' | 'raw';

export interface Cell {
	/** What tells it from the others while the notebook is open. */
	readonly key: string;
	/** What the file says of it. */
	readonly raw: JsonObject;
}

export interface Notebook {
	readonly cells: readonly Cell[];
	/** What a level is moved by in the file; empty when it is all in one line. */
	readonly indent: string;
	/** What the file says; its cells are the ones above. */
	readonly raw: JsonObject;
	/** What the file ends with, after its last brace. */
	readonly tail: string;
}

/** Why a text is not a notebook the app reads. */
export type NotebookFault = 'invalid' | 'old';

export class NotebookError extends Error {
	constructor(fault: NotebookFault) {
		super(fault);
		this.name = 'NotebookError';
		this.fault = fault;
	}

	readonly fault: NotebookFault;
}

/** What a new notebook is of: how Jupyter names what runs it. */
export const NOTEBOOK_LANGUAGES = {
	javascript: { label: 'JavaScript', name: 'javascript' },
	python: { label: 'Python', name: 'python3' },
	typescript: { label: 'TypeScript', name: 'typescript' },
} as const;

export type NotebookLanguage = keyof typeof NOTEBOOK_LANGUAGES;

const KINDS: readonly string[] = [
	'code',
	'markdown',
	'raw',
] satisfies CellKind[];

/** The names Jupyter gives to a language that is known here by another. */
const LANGUAGE_NAMES: Readonly<Partial<Record<string, string>>> = {
	deno: 'typescript',
	ipython: 'python',
	ipython3: 'python',
	js: 'javascript',
	node: 'javascript',
	py: 'python',
	python3: 'python',
	sh: 'bash',
	ts: 'typescript',
};

/** The words that, alone in the first line of a cell, say what the rest is written in. */
const MAGIC =
	/^\s*%%(?<name>bash|html|javascript|js|latex|markdown|perl|python|python3|ruby|script|sh|sql|svg|ts|typescript)\b/u;

const languageName = (name: string) => {
	const known = name.trim().toLowerCase();

	return LANGUAGE_NAMES[known] ?? known;
};

/** Its keys in the order Jupyter writes them: by the alphabet. */
const sorted = (raw: JsonObject): JsonObject =>
	Object.fromEntries(
		Object.entries(raw).toSorted(([one], [other]) =>
			one < other ? -1 : Number(one > other),
		),
	);

/**
 * A text as the file has it: the list of its lines, each with its end.
 *
 * @param text - the text
 *
 * @returns its lines
 */
export const linesOf = (text: string) => {
	const lines = text.split('\n');
	const last = lines.pop();

	return [...lines.map((line) => `${line}\n`), ...(last ? [last] : [])];
};

/** Whether the cells of a notebook have a name of their own, since nbformat 4.5. */
const hasIds = ({ raw }: Notebook) =>
	Number(plain(raw.nbformat)) > 4 || Number(plain(raw.nbformat_minor)) >= 5;

const newId = () => crypto.randomUUID().slice(0, 8);

const EMPTY: JsonObject = {
	cells: [],
	metadata: {},
	nbformat: 4,
	nbformat_minor: 5,
};

/**
 * A notebook with nothing in it but a cell to start from.
 *
 * @param language - what its code is written in
 *
 * @returns the notebook
 */
export const newNotebook = (language: NotebookLanguage): Notebook => {
	const { label, name } = NOTEBOOK_LANGUAGES[language];
	const id = newId();

	return {
		indent: ' ',
		tail: '\n',
		cells: [
			{
				key: id,
				raw: {
					id,
					cell_type: 'code',
					execution_count: null,
					metadata: {},
					outputs: [],
					source: [],
				},
			},
		],
		raw: {
			...EMPTY,
			metadata: {
				kernelspec: { display_name: label, language, name },
				language_info: { name: language },
			},
		},
	};
};

/**
 * Reads the text of a notebook. A file with nothing in it is a new one, of Python.
 *
 * @param text - what the file says
 *
 * @returns the notebook
 */
export const readNotebook = (text: string): Notebook => {
	if (!text.trim()) return newNotebook('python');

	let read: Json;

	try {
		read = readJson(text);
	} catch {
		throw new NotebookError('invalid');
	}

	const raw = objectOf(read);
	const { cells } = raw;

	// before the version 4 the cells were in sheets
	if (raw.worksheets !== undefined || Number(plain(raw.nbformat)) < 4)
		throw new NotebookError('old');
	if (!Array.isArray(cells)) throw new NotebookError('invalid');

	const taken = new Set<string>();

	return {
		indent: /^\{\r?\n(?<indent>[\t ]+)/u.exec(text)?.groups?.indent ?? '',
		raw,
		tail: /\}(?<tail>\s*)$/u.exec(text)?.groups?.tail ?? '',
		cells: cells.map((cell, index) => {
			const own = objectOf(cell);
			const id = textOf(own.id);
			const key = id && !taken.has(id) ? id : `at-${index}`;

			taken.add(key);

			return { key, raw: own };
		}),
	};
};

/**
 * The text of the file of a notebook.
 *
 * @param notebook - the notebook
 *
 * @returns what the file says
 */
export const writeNotebook = (notebook: Notebook) =>
	JSON.stringify(
		// its keys stay in the order they had
		{ ...notebook.raw, cells: notebook.cells.map(({ raw }) => raw) },
		undefined,
		notebook.indent,
	) + notebook.tail;

export const kindOf = ({ raw }: Cell): CellKind => {
	const kind = textOf(raw.cell_type);

	return KINDS.includes(kind) ? (kind as CellKind) : 'raw';
};

/**
 * The code of a cell apart from the line that says what it is written in, which is of
 * Jupyter and of no language.
 *
 * @param source - the text of the cell
 *
 * @returns the line, with its end, and the code; an empty line when there is none
 */
export const partMagic = (source: string) => {
	const end = source.indexOf('\n') + 1;
	const has = MAGIC.test(source);

	return {
		code: has ? source.slice(end || source.length) : source,
		magic: has ? source.slice(0, end || source.length) : '',
	};
};

export const sourceOf = ({ raw }: Cell) => textOf(raw.source);

/** What the cell was the last time it ran: `[3]`; nothing when it did not. */
export const countOf = ({ raw }: Cell) => {
	const count = plain(raw.execution_count);

	return typeof count === 'number' ? count : undefined;
};

export const outputsOf = ({ raw }: Cell): readonly JsonObject[] =>
	Array.isArray(raw.outputs) ? raw.outputs.map(objectOf) : [];

/**
 * The language the code of a notebook is written in.
 *
 * @param notebook - the notebook
 *
 * @returns its name, in lower case; Python when it does not say
 */
export const notebookLanguage = ({ raw }: Notebook) => {
	const metadata = objectOf(raw.metadata);

	return languageName(
		textOf(objectOf(metadata.language_info).name) ||
			textOf(objectOf(metadata.kernelspec).language) ||
			textOf(objectOf(metadata.kernelspec).name) ||
			'python',
	);
};

/**
 * The language a cell is written in: its own when it says one, or the notebook's.
 *
 * @param notebook - the notebook
 * @param cell - the cell
 *
 * @returns its name, in lower case
 */
export const cellLanguage = (notebook: Notebook, cell: Cell) => {
	const kind = kindOf(cell);

	if (kind !== 'code') return kind === 'markdown' ? 'markdown' : 'text';

	const own =
		textOf(objectOf(objectOf(cell.raw.metadata).vscode).languageId) ||
		MAGIC.exec(sourceOf(cell))?.groups?.name;

	return own ? languageName(own) : notebookLanguage(notebook);
};

/**
 * A name for the text of a cell, as if it were a file beside its notebook: it chooses
 * its grammar and its formatter.
 *
 * @param path - the notebook
 * @param key - the cell
 * @param language - what it is written in
 *
 * @returns the path of a file that is not there
 */
export const cellPath = (path: string, key: string, language: string) =>
	`${path}#${key}.${byName(language)?.extensions?.[0] ?? 'txt'}`;

/**
 * The text of a Markdown cell, with the pictures that go inside it in place of their
 * names.
 *
 * @param cell - the cell
 *
 * @returns its Markdown
 */
export const markdownOf = (cell: Cell) => {
	const attached = objectOf(cell.raw.attachments);

	return sourceOf(cell).replaceAll(
		/\(attachment:(?<name>[^\s)]+)/gu,
		(whole, name: string) => {
			const [found] = Object.entries(
				objectOf(attached[name] ?? attached[decodeURI(name)]),
			);

			return found
				? `(data:${found[0]};base64,${textOf(found[1]).replaceAll(/\s/gu, '')}`
				: whole;
		},
	);
};

/** Changes one cell of a notebook; the notebook itself when nothing changes. */
const withCell = (
	notebook: Notebook,
	key: string,
	change: (raw: JsonObject) => JsonObject,
): Notebook => ({
	...notebook,
	cells: notebook.cells.map((cell) =>
		cell.key === key ? { ...cell, raw: change(cell.raw) } : cell,
	),
});

/** A source as the file had it before: in one text, or in its lines. */
const sourceAs = (before: Json | undefined, text: string): Json =>
	before === undefined || Array.isArray(before) ? linesOf(text) : text;

export const setSource = (notebook: Notebook, key: string, text: string) =>
	withCell(notebook, key, (raw) => ({
		...raw,
		source: sourceAs(raw.source, text),
	}));

const cellOf = (notebook: Notebook, kind: CellKind, text = ''): Cell => {
	const id = newId();

	return {
		key: id,
		raw: sorted({
			cell_type: kind,
			metadata: {},
			source: linesOf(text),
			...(kind === 'code' && { execution_count: null, outputs: [] }),
			...(hasIds(notebook) && { id }),
		}),
	};
};

/**
 * Puts a new cell in a notebook.
 *
 * @param notebook - the notebook
 * @param at - its place, from 0
 * @param kind - what it is
 *
 * @returns the notebook, and the key of the cell
 */
export const insertCell = (notebook: Notebook, at: number, kind: CellKind) => {
	const cell = cellOf(notebook, kind);

	return {
		key: cell.key,
		notebook: {
			...notebook,
			cells: notebook.cells.toSpliced(at, 0, cell),
		},
	};
};

export const removeCell = (notebook: Notebook, key: string): Notebook => ({
	...notebook,
	cells: notebook.cells.filter((cell) => cell.key !== key),
});

/**
 * Moves a cell up or down.
 *
 * @param notebook - the notebook
 * @param key - the cell
 * @param by - how many places: less than 0 is up
 *
 * @returns the notebook; the same one when the cell has nowhere to go
 */
export const moveCell = (
	notebook: Notebook,
	key: string,
	by: number,
): Notebook => {
	const from = notebook.cells.findIndex((cell) => cell.key === key);
	const to = from + by;

	if (from === -1 || to < 0 || to >= notebook.cells.length) return notebook;

	return {
		...notebook,
		cells: notebook.cells
			.toSpliced(from, 1)
			.toSpliced(to, 0, notebook.cells[from]),
	};
};

/**
 * Parts a cell in two where the cursor is. What running it gave stays with the second,
 * which has its last line.
 *
 * @param notebook - the notebook
 * @param key - the cell
 * @param offset - where, in its text
 *
 * @returns the notebook, and the key of the second cell
 */
export const splitCell = (notebook: Notebook, key: string, offset: number) => {
	const at = notebook.cells.findIndex((cell) => cell.key === key);
	const cell = notebook.cells[at];

	if (!cell) return { key, notebook };

	const text = sourceOf(cell);
	const first = cellOf(notebook, kindOf(cell));
	const before = {
		...first,
		raw: {
			...first.raw,
			metadata: cell.raw.metadata ?? {},
			source: linesOf(text.slice(0, offset).replace(/\n$/u, '')),
		},
	};

	return {
		key,
		notebook: {
			...notebook,
			cells: notebook.cells.toSpliced(at, 1, before, {
				...cell,
				raw: {
					...cell.raw,
					source: sourceAs(
						cell.raw.source,
						text.slice(offset).replace(/^\n/u, ''),
					),
				},
			}),
		},
	};
};

/**
 * Makes a cell another kind of cell. What only its old kind has is dropped.
 *
 * @param notebook - the notebook
 * @param key - the cell
 * @param kind - what it will be
 *
 * @returns the notebook
 */
export const setKind = (notebook: Notebook, key: string, kind: CellKind) =>
	withCell(notebook, key, (raw) => {
		const { attachments, execution_count = null, outputs, ...rest } = raw;

		return sorted({
			...rest,
			cell_type: kind,
			...(kind === 'code'
				? {
						execution_count,
						outputs: outputs ?? [],
					}
				: attachments !== undefined && { attachments }),
		});
	});

/**
 * Says what running a cell gave.
 *
 * @param notebook - the notebook
 * @param key - the cell
 * @param outputs - what it gave, as the file keeps it
 * @param count - which run it was; none while it runs
 *
 * @returns the notebook
 */
export const setOutputs = (
	notebook: Notebook,
	key: string,
	outputs: readonly JsonObject[],
	count?: number,
) =>
	withCell(notebook, key, (raw) => ({
		...raw,
		execution_count: count ?? null,
		outputs: [...outputs],
	}));

/**
 * Forgets what running the cells gave.
 *
 * @param notebook - the notebook
 * @param key - the only cell to be cleared; all of them without it
 *
 * @returns the notebook
 */
export const clearOutputs = (notebook: Notebook, key?: string): Notebook => ({
	...notebook,
	cells: notebook.cells.map((cell) =>
		kindOf(cell) === 'code' && (key === undefined || cell.key === key)
			? {
					...cell,
					raw: { ...cell.raw, execution_count: null, outputs: [] },
				}
			: cell,
	),
});
