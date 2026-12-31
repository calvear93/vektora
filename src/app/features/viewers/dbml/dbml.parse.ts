import { Compiler, DEFAULT_ENTRY, MemoryProjectLayout } from '@dbml/parse';
import { type DbSchema, readDatabase } from './dbml.model.ts';
import { quotePath, type TextChange } from './dbml.scan.ts';
import {
	boxesOf,
	readVdbml,
	VDBML_WORDS,
	type VdbmlKind,
} from './vdbml.model.ts';

/** What is wrong with a DBML text, with where it is. */
export class DbmlError extends Error {
	override name = 'DbmlError';
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null;

const listOf = (value: unknown): unknown[] =>
	Array.isArray(value) ? value : [];

// a note is given with where it was written: only its text is kept
const noteOf = (note: unknown) => (isRecord(note) ? note.value : note);

// the line something begins on, from one: the parser says where each thing was written
const lineOf = (item: Record<string, unknown>) => {
	const start = isRecord(item.token) ? item.token.start : undefined;

	return isRecord(start) && typeof start.line === 'number'
		? start.line
		: undefined;
};

// the line it ends on: with the first, what of the text a table is written in
const endLineOf = (item: Record<string, unknown>) => {
	const end = isRecord(item.token) ? item.token.end : undefined;

	return isRecord(end) && typeof end.line === 'number' ? end.line : undefined;
};

// what of the text it is written in, in characters
const spanOf = (item: Record<string, unknown>) => {
	const { end, start } = isRecord(item.token) ? item.token : {};

	return isRecord(start) && isRecord(end)
		? [start.offset, end.offset]
		: undefined;
};

// the columns of a table with the ones of its partials (`~base`) where each was written; a
// column of the table itself is the one that counts, and after it the last partial
const withPartials = (
	table: Record<string, unknown>,
	partials: Map<string, unknown[]>,
) => {
	const own = listOf(table.fields);
	const used = listOf(table.partials)
		.filter(isRecord)
		.toSorted((a, b) => Number(a.order) - Number(b.order));

	if (used.length === 0) return own;

	const nameOf = (field: unknown) =>
		isRecord(field) ? field.name : undefined;
	const ownNames = new Set(own.map(nameOf));
	const slots: unknown[][] = [];
	let next = 0;

	// a partial takes the place its `order` says among the columns
	for (let place = 0, at = 0; place < own.length + used.length; place += 1) {
		const partial = used[at];

		if (partial && Number(partial.order) === place) {
			slots.push(
				(typeof partial.name === 'string'
					? (partials.get(partial.name) ?? [])
					: []
				).filter((field) => !ownNames.has(nameOf(field))),
			);
			at += 1;
		} else if (next < own.length) {
			slots.push([own[next]]);
			next += 1;
		}
	}

	const seen = new Set<unknown>();

	// the last one written wins: read from the end, then set back in order
	return slots
		.flat()
		.toReversed()
		.filter((field) => {
			const name = nameOf(field);

			if (seen.has(name)) return false;

			seen.add(name);

			return true;
		})
		.toReversed();
};

/**
 * Sets what the parser gives for a text (its tables in one list, each with the name
 * of its schema) out as the model reads it: schema by schema.
 *
 * @param raw - what the parser gives
 *
 * @returns the same, by schema
 */
export const bySchema = (
	raw: unknown,
): {
	schemas: unknown[];
	enums?: unknown[];
	notes?: unknown[];
	tableGroups?: unknown[];
} => {
	if (!isRecord(raw)) return { schemas: [] };

	const partials = new Map<string, unknown[]>();

	for (const partial of listOf(raw.tablePartials))
		if (isRecord(partial) && typeof partial.name === 'string')
			partials.set(partial.name, listOf(partial.fields));

	const schemas = new Map<
		string,
		{ name: string; refs: unknown[]; tables: unknown[] }
	>();
	const schema = (name: unknown) => {
		const key = typeof name === 'string' && name !== '' ? name : 'public';
		const found = schemas.get(key) ?? { name: key, refs: [], tables: [] };

		schemas.set(key, found);

		return found;
	};

	for (const table of listOf(raw.tables)) {
		if (!isRecord(table)) continue;

		schema(table.schemaName).tables.push({
			...table,
			endLine: endLineOf(table),
			line: lineOf(table),
			note: noteOf(table.note),
			span: spanOf(table),
			fields: withPartials(table, partials).map((field) =>
				isRecord(field)
					? {
							...field,
							line: lineOf(field),
							note: noteOf(field.note),
							span: spanOf(field),
						}
					: field,
			),
		});
	}

	schema(null).refs.push(
		...listOf(raw.refs).map((ref) =>
			isRecord(ref)
				? { ...ref, line: lineOf(ref), span: spanOf(ref) }
				: ref,
		),
	);

	return {
		schemas: [...schemas.values()],
		enums: listOf(raw.enums).map((item) =>
			isRecord(item)
				? {
						...item,
						endLine: endLineOf(item),
						line: lineOf(item),
						span: spanOf(item),
						values: listOf(item.values).map((value) =>
							isRecord(value)
								? {
										...value,
										line: lineOf(value),
										note: noteOf(value.note),
										span: spanOf(value),
									}
								: value,
						),
					}
				: item,
		),
		notes: listOf(raw.notes).map((item) =>
			isRecord(item)
				? {
						...item,
						endLine: endLineOf(item),
						line: lineOf(item),
						span: spanOf(item),
					}
				: item,
		),
		tableGroups: listOf(raw.tableGroups).map((item) =>
			isRecord(item)
				? { ...item, note: noteOf(item.note), span: spanOf(item) }
				: item,
		),
	};
};

/** The line and the column, both from one, of a place in a text. */
const placeOf = (text: string, offset: number) => {
	const before = text.slice(0, offset).split('\n');

	return `${before.length}:${(before.at(-1)?.length ?? 0) + 1}`;
};

/** Something wrong in a text: what of it, by its characters, and why. */
export interface DbmlProblem {
	from: number;
	message: string;
	to: number;
}

const compilerOf = (text: string) => {
	const layout = new MemoryProjectLayout();

	layout.setSource(DEFAULT_ENTRY, text);

	return new Compiler(layout);
};

const problemsIn = (compiler: Compiler): DbmlProblem[] =>
	compiler.parse
		.errors(DEFAULT_ENTRY)
		.map(({ diagnostic, end, start }) => ({
			from: start,
			message: diagnostic,
			to: end,
		}))
		.toSorted((a, b) => a.from - b.from);

/**
 * All that is wrong with a DBML text, in the order it is written.
 *
 * @param text - the DBML text
 * @param isExtended - whether it may have what is only of `.vdbml`
 *
 * @returns its problems; none when it can be drawn
 */
export const problemsOf = (text: string, isExtended = false) =>
	problemsIn(compilerOf(readVdbml(text, isExtended).plain));

/** What may be written at a place of a text. */
export interface DbmlWord {
	/** What is written for it. */
	insert: string;
	label: string;
	/** What it is: a table, a column, a type, a word of the language. */
	kind: 'class' | 'keyword' | 'property' | 'type';
}

// what the parser calls each kind of what it offers, in the numbers of its own editor
const KINDS: Record<number, DbmlWord['kind'] | undefined> = {
	3: 'property',
	5: 'class',
	15: 'type',
	24: 'type',
};

// what fits in a block of `.vdbml`: the names of what it is made on, or what a line of it
// may begin with
const ownWords = (
	text: string,
	offset: number,
	kind: VdbmlKind,
): DbmlWord[] => {
	const line = text.slice(text.lastIndexOf('\n', offset - 1) + 1, offset);

	if (/^\s*(?:on|uses)\s*:/iu.test(line)) {
		// the block the cursor is in may be half written: the rest of the text says
		const { boxes, plain } = readVdbml(text, true);
		const tables = [
			...plain.matchAll(
				/^[\t ]*table[\t ]+(?<name>(?:"[^"]*"|\w+)(?:\.(?:"[^"]*"|\w+))?)/gimu,
			),
		].map(({ groups }) => groups?.name ?? '');

		return [...tables, ...boxes.map(({ parts }) => quotePath(parts))].map(
			(name) => ({ insert: name, kind: 'class', label: name }),
		);
	}
	if (!/^\s*\w*$/u.test(line)) return [];

	const words = {
		function: ['in', 'returns', 'uses: []', 'body: ', 'note: '],
		procedure: ['in', 'out', 'inout', 'uses: []', 'body: ', 'note: '],
		sequence: ['start: ', 'increment: ', 'note: '],
		trigger: ['after', 'before', 'on: []', 'body: ', 'note: '],
		type: ['base: ', 'note: '],
		view: ['uses: []', 'body: ', 'note: '],
	}[kind];

	return words.map((word) => ({
		insert: word,
		kind: 'keyword',
		label: word.split(':', 1)[0] ?? word,
	}));
};

/**
 * What may be written at a place of a DBML text: the tables, the columns and the enums it
 * has, the types, and the words of the language that fit there.
 *
 * @param text - the DBML text
 * @param offset - the place, in characters from the start
 * @param isExtended - whether it may have what is only of `.vdbml`
 *
 * @returns what is offered
 */
export const wordsAt = (
	text: string,
	offset: number,
	isExtended = false,
): DbmlWord[] => {
	const own = readVdbml(text, isExtended);
	const box = own.boxes.find(
		({ span }) => span[0] < offset && offset < span[1],
	);

	// the parser is not told of what is in one of these
	if (box) return ownWords(text, offset, box.kind);

	const { plain } = own;
	const { autocompletionProvider } = compilerOf(plain).initMonacoServices();
	const before = text.slice(0, offset).split('\n');
	// the parser answers to an editor that is not this one: it is told what it asks of it
	const model = {
		getOffsetAt: () => offset,
		getValue: () => plain,
		uri: DEFAULT_ENTRY.absolute,
	} as unknown as Parameters<
		typeof autocompletionProvider.provideCompletionItems
	>[0];
	const place = {
		column: (before.at(-1)?.length ?? 0) + 1,
		lineNumber: before.length,
	} as Parameters<typeof autocompletionProvider.provideCompletionItems>[1];
	const { suggestions } = autocompletionProvider.provideCompletionItems(
		model,
		place,
	);

	const line = before.at(-1) ?? '';
	const blocks: DbmlWord[] =
		isExtended && /^[A-Za-z]*$/u.test(line)
			? [...Object.values(VDBML_WORDS), 'Tag'].map((word) => ({
					insert: `${word} `,
					kind: 'keyword',
					label: word,
				}))
			: [];

	return suggestions
		.map(({ insertText, kind, label }): DbmlWord => {
			const name = typeof label === 'string' ? label : label.label;

			return {
				insert: insertText,
				kind: KINDS[kind] ?? 'keyword',
				label: name,
			};
		})
		.concat(blocks);
};

/**
 * Reads a DBML text into its tables and their relations.
 *
 * @param text - the DBML text
 * @param isExtended - whether it may have what is only of `.vdbml`
 *
 * @throws DbmlError with the first problem of the text and where it is (`line:column`)
 * @returns the tables and the relations
 */
export const parseDbml = (text: string, isExtended = false): DbSchema => {
	const own = readVdbml(text, isExtended);
	const compiler = compilerOf(own.plain);
	const [problem] = problemsIn(compiler);

	if (problem)
		throw new DbmlError(
			`${placeOf(text, problem.from)} ${problem.message}`,
		);

	return readDatabase(bySchema(compiler.parse.rawDb(DEFAULT_ENTRY)), {
		boxes: boxesOf(text, own),
		marks: own.marks,
		tags: own.tags,
	});
};

/** The name of a table as the parser takes it. */
interface TableName {
	schema: string;
	table: string;
}

/**
 * What gives a table another name wherever the text names it.
 *
 * @param text - the text
 * @param isExtended - whether it may have what is only of `.vdbml`
 * @param from - its name
 * @param to - the new one
 *
 * @returns what changes in the text; nothing when the name is taken
 */
export const renamedTable = (
	text: string,
	isExtended: boolean,
	from: TableName,
	to: TableName,
): TextChange[] =>
	compilerOf(readVdbml(text, isExtended).plain)
		.renameTableEdit(DEFAULT_ENTRY, from, to)
		.map(({ end, newText, start }) => ({
			from: start,
			insert: newText,
			to: end,
		}));
