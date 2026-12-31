import { type Point } from '../shell/view.model.ts';
import { type Span } from './dbml.scan.ts';
import { tagsIn, type VdbmlKind, type VdbmlMark } from './vdbml.model.ts';
import { roundedPath, router } from './dbml.route.ts';

export interface DbColumn {
	isNotNull: boolean;
	isPrimary: boolean;
	isUnique: boolean;
	name: string;
	type: string;
	/** What it holds when nothing is given, as it is written. */
	default?: string;
	/** Of a parameter: whether it goes in, comes out, or is what a function gives. */
	direction?: 'in' | 'inout' | 'out' | 'returns';
	/** The id of the box of the enum its type is. */
	enum?: string;
	/** Whether it is a trait of a type or of a sequence: its name is a word of the format. */
	isField?: boolean;
	/** Whether it points at a column of another table. */
	isForeign?: boolean;
	/** Whether its value counts up by itself. */
	isIncrement?: boolean;
	/** Whether an index of its table has it. */
	isIndexed?: boolean;
	/** The line of the text it is written on, from one. */
	line?: number;
	note?: string;
	/** Where it is written. */
	span?: Span;
}

/** An index of a table that is no key. */
export interface DbIndex {
	/** Its columns; an expression as it is written, between its marks. */
	columns: string[];
	isUnique?: boolean;
	name?: string;
}

export interface DbTable {
	/** `schema.name`, or the bare name in the `public` schema: what a relation points at. */
	id: string;
	columns: DbColumn[];
	name: string;
	/** The short name the text gives it. */
	alias?: string;
	/** The code of a routine, a view or a trigger. */
	body?: string;
	/** The colour its head is given in the text. */
	color?: string;
	/** The last line of the text it is written on, from one. */
	endLine?: number;
	/** The group of tables it is in. */
	group?: string;
	/** Whether what goes from it to what it uses is seen to flow. */
	isAnimated?: boolean;
	/** What is drawn in a box that is not a table: the values of an enum, a note, a routine… */
	kind?: 'enum' | 'note' | VdbmlKind;
	indexes?: DbIndex[];
	/** The line of the text it is written on, from one. */
	line?: number;
	note?: string;
	schema?: string;
	/** Where it is written. */
	span?: Span;
	tags?: string[];
	/** The names of what a routine, a view or a trigger is made on. */
	uses?: string[];
}

/** Tables the text puts together, under a name. */
export interface DbGroup {
	name: string;
	tables: string[];
	color?: string;
	note?: string;
	span?: Span;
}

export interface DbRefEnd {
	column: string;
	table: string;
}

export type DbRefKind = '1-1' | '1-n' | 'n-1' | 'n-n';

export interface DbRef {
	from: DbRefEnd;
	kind: DbRefKind;
	to: DbRefEnd;
	color?: string;
	/** Whether it is seen to flow. */
	isAnimated?: boolean;
	/** Whether the text turns it off: it is told, and drawn as a broken line. */
	isInactive?: boolean;
	/** Whether it only says what enum a column is of: no relation of the database. */
	isSoft?: boolean;
	/** Whether it says what a routine, a view or a trigger is made on; it is soft too. */
	isUse?: boolean;
	/** The line of the text it is written on, from one. */
	line?: number;
	name?: string;
	onDelete?: string;
	onUpdate?: string;
	/** Where it is written: the setting of a column, or a `Ref` of its own. */
	span?: Span;
	/** Whether each end may have none: the start first. */
	optional?: [boolean, boolean];
}

export interface DbSchema {
	refs: DbRef[];
	tables: DbTable[];
	groups?: DbGroup[];
	/** The colour of the tags that are given one. */
	tags?: Record<string, string>;
}

export interface TableBox {
	height: number;
	table: DbTable;
	width: number;
	x: number;
	y: number;
	/** Whether only its head is drawn. */
	isFolded?: boolean;
	/** The lines of a note, as they fit in its box. */
	lines?: string[];
}

/** Where the person left the boxes of a diagram, kept beside its file. */
export interface DbLayout {
	/** The boxes of which only the head is drawn. */
	folded: string[];
	/** Where each box that was moved is, by its id. */
	tables: Record<string, Point>;
}

/** The room a group of tables takes, behind them. */
export interface GroupZone {
	group: DbGroup;
	height: number;
	width: number;
	x: number;
	y: number;
}

/** How an end of a relation is drawn: a foot for many, a bar for one, a ring for none. */
export interface RefFoot {
	/** The strokes of the foot or of the bar, as the `d` of an SVG path. */
	path: string;
	/** Where the ring is, when the end may have none. */
	ring?: Point;
}

export interface RefMarker extends Point {
	label: '1' | 'n';
}

export interface RefLine {
	end: Point;
	/** How each end is drawn: the start first. */
	feet: [RefFoot, RefFoot];
	/** The cardinality of each end, placed beside it: the start first. */
	markers: [RefMarker, RefMarker];
	/** Straight stretches from `start` to `end` around the tables, as the `d` of an SVG path. */
	path: string;
	ref: DbRef;
	start: Point;
}

export interface Diagram {
	groups: GroupZone[];
	height: number;
	refs: RefLine[];
	tables: TableBox[];
	width: number;
	/** Where it begins: before zero once a box was taken there. */
	x: number;
	y: number;
}

/** Where the diagram sits in its pane: a translation, and a scale. */
/** The height of the row that names a table. */
export const HEADER_HEIGHT = 32;

/** The height of the row of a column. */
export const ROW_HEIGHT = 26;

/** The narrowest a table is drawn. */
export const MIN_TABLE_WIDTH = 180;

/** The free space around the whole diagram. */
export const DIAGRAM_PADDING = 32;

/** The space between two tables, one above the other. */
export const TABLE_GAP = 40;

/** The space between two columns of tables: the relations bend in it. */
export const COLUMN_GAP = 112;

/** How far from its end a cardinality mark is written. */
export const MARKER_OFFSET = 12;

/** The height of a line of a note. */
export const NOTE_LINE = 18;

/** The height of the row of tags of a box. */
export const TAGS_HEIGHT = 28;

/** How wide a note is. */
export const NOTE_WIDTH = 220;

/** The room a group leaves around its tables, and over them for its name. */
export const GROUP_PAD = 14;
export const GROUP_HEAD = 26;

// how many characters of a note fit in a line of its box
const NOTE_CHARS = 30;

// how wide a character of the marks of a column is: smaller than its name
const FLAG_WIDTH = 6.2;

/** What a routine, a view or a trigger can be made on, besides a table. */
const USABLE = ['view', 'function', 'procedure', 'sequence', 'type', 'enum'];

// no DOM here, so no text is measured: a character of the 12px mono font is about this wide
const CHAR_WIDTH = 7.4;

// what a row holds besides its texts: the key mark, the paddings, the gap between name and type
const ROW_CHROME = 68;

const DEFAULT_SCHEMA = 'public';

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const listOf = (value: unknown): unknown[] =>
	Array.isArray(value) ? value : [];

const textOf = (value: unknown): string | undefined =>
	typeof value === 'string' && value !== '' ? value : undefined;

const idOf = (schema: string | undefined, name: string) =>
	schema === undefined || schema === DEFAULT_SCHEMA
		? name
		: `${schema}.${name}`;

const readType = (type: unknown): string => {
	if (typeof type === 'string') return type;

	if (!isRecord(type)) return '';

	const name = textOf(type.type_name) ?? '';
	const schema = textOf(type.schemaName);

	return schema === undefined ? name : `${schema}.${name}`;
};

// a key made of several columns is written as an index of the table, not on its columns
const readIndexKeys = (indexes: unknown): Set<string> => {
	const keys = new Set<string>();

	for (const index of listOf(indexes)) {
		if (!isRecord(index) || index.pk !== true) continue;

		for (const column of listOf(index.columns)) {
			const name = isRecord(column) ? textOf(column.value) : undefined;

			if (name !== undefined) keys.add(name);
		}
	}

	return keys;
};

// only what was said: a model is compared whole, and what is not there is not a key of it
const said = <T extends object>(value: T): T =>
	Object.fromEntries(
		Object.entries(value).filter(([, one]) => one !== undefined),
	) as T;

const lineOf = (value: unknown) =>
	typeof value === 'number' && value > 0 ? value : undefined;

const spanOf = (value: unknown): Span | undefined =>
	Array.isArray(value) &&
	typeof value[0] === 'number' &&
	typeof value[1] === 'number'
		? [value[0], value[1]]
		: undefined;

// a default is written as it is in the text: a text between quotes, the rest bare
const readDefault = (value: unknown) => {
	if (!isRecord(value) || value.value === undefined || value.value === null)
		return;

	const text = String(value.value);

	if (value.type === 'string') return `'${text}'`;

	return value.type === 'expression' ? `\`${text}\`` : text;
};

// the columns an index that is no key has
const readIndexed = (indexes: unknown): Set<string> => {
	const indexed = new Set<string>();

	for (const index of listOf(indexes)) {
		if (!isRecord(index) || index.pk === true) continue;

		for (const column of listOf(index.columns)) {
			const name = isRecord(column) ? textOf(column.value) : undefined;

			if (name !== undefined) indexed.add(name);
		}
	}

	return indexed;
};

const readIndexes = (indexes: unknown): DbIndex[] | undefined => {
	const read = listOf(indexes).flatMap((index): DbIndex[] => {
		if (!isRecord(index) || index.pk === true) return [];

		const columns = listOf(index.columns).flatMap((column) => {
			const name = isRecord(column) ? textOf(column.value) : undefined;

			if (name === undefined || !isRecord(column)) return [];

			return [column.type === 'expression' ? `\`${name}\`` : name];
		});

		return columns.length === 0
			? []
			: [
					said({
						columns,
						isUnique: index.unique === true || undefined,
						name: textOf(index.name),
					}),
				];
	});

	return read.length > 0 ? read : undefined;
};

const readColumn = (
	field: unknown,
	keys: Set<string>,
	indexed: Set<string>,
): DbColumn[] => {
	if (!isRecord(field)) return [];

	const name = textOf(field.name);

	if (name === undefined) return [];

	return [
		said({
			default: readDefault(field.dbdefault),
			isIncrement: field.increment === true || undefined,
			isIndexed: indexed.has(name) || undefined,
			isNotNull: field.not_null === true,
			isPrimary: field.pk === true || keys.has(name),
			isUnique: field.unique === true,
			line: lineOf(field.line),
			name,
			note: textOf(field.note),
			span: spanOf(field.span),
			type: readType(field.type),
		}),
	];
};

const readTable = (table: unknown, schema: string | undefined): DbTable[] => {
	if (!isRecord(table)) return [];

	const name = textOf(table.name);

	if (name === undefined) return [];

	const keys = readIndexKeys(table.indexes);
	const indexed = readIndexed(table.indexes);

	return [
		said({
			alias: textOf(table.alias),
			color: textOf(table.headerColor),
			id: idOf(schema, name),
			endLine: lineOf(table.endLine),
			indexes: readIndexes(table.indexes),
			line: lineOf(table.line),
			name,
			note: textOf(table.note),
			schema: schema === DEFAULT_SCHEMA ? undefined : schema,
			span: spanOf(table.span),
			columns: listOf(table.fields).flatMap((field) =>
				readColumn(field, keys, indexed),
			),
		}),
	];
};

const readEndpoint = (endpoint: unknown) => {
	if (!isRecord(endpoint)) return;

	const name = textOf(endpoint.tableName);
	const columns = listOf(endpoint.fieldNames).filter(
		(column) => typeof column === 'string',
	);

	if (name === undefined || columns.length === 0) return;

	// `*` and `1`, and `0..*` and `0..1` where the end may have none
	const relation =
		typeof endpoint.relation === 'string' ? endpoint.relation : '';

	return {
		columns,
		isMany: relation.includes('*'),
		isOptional: relation.startsWith('0'),
		table: idOf(textOf(endpoint.schemaName), name),
	};
};

// a relation over several columns is drawn as one line per pair of columns
const readRef = (ref: unknown): DbRef[] => {
	if (!isRecord(ref)) return [];

	const [first, second] = listOf(ref.endpoints).map((endpoint) =>
		readEndpoint(endpoint),
	);

	if (first === undefined || second === undefined) return [];

	const kind: DbRefKind = `${first.isMany ? 'n' : '1'}-${second.isMany ? 'n' : '1'}`;
	const pairs = Math.min(first.columns.length, second.columns.length);

	const isOptional = first.isOptional || second.isOptional;

	return Array.from({ length: pairs }, (_, index) =>
		said({
			color: textOf(ref.color),
			from: { column: first.columns[index] ?? '', table: first.table },
			kind,
			line: lineOf(ref.line),
			name: textOf(ref.name),
			onDelete: textOf(ref.onDelete),
			onUpdate: textOf(ref.onUpdate),
			isInactive: ref.inactive === true || undefined,
			span: spanOf(ref.span),
			optional: isOptional
				? ([first.isOptional, second.isOptional] as [boolean, boolean])
				: undefined,
			to: { column: second.columns[index] ?? '', table: second.table },
		}),
	);
};

/** The id of the box of an enum: a table may have its name. */
const enumId = (name: string) => `enum:${name}`;

const readEnum = (item: unknown): DbTable[] => {
	if (!isRecord(item)) return [];

	const name = textOf(item.name);

	if (name === undefined) return [];

	const schema = textOf(item.schemaName);

	return [
		said({
			id: enumId(idOf(schema, name)),
			endLine: lineOf(item.endLine),
			kind: 'enum' as const,
			line: lineOf(item.line),
			name: idOf(schema, name),
			note: textOf(item.note),
			span: spanOf(item.span),
			columns: listOf(item.values).flatMap((value) => {
				const label = isRecord(value) ? textOf(value.name) : undefined;

				return label === undefined || !isRecord(value)
					? []
					: [
							said({
								isNotNull: false,
								isPrimary: false,
								isUnique: false,
								line: lineOf(value.line),
								name: label,
								note: textOf(value.note),
								span: spanOf(value.span),
								type: '',
							}),
						];
			}),
		}),
	];
};

const readNote = (item: unknown): DbTable[] => {
	if (!isRecord(item)) return [];

	const name = textOf(item.name);

	return name === undefined
		? []
		: [
				said({
					color: textOf(item.color),
					columns: [],
					id: `note:${name}`,
					endLine: lineOf(item.endLine),
					kind: 'note' as const,
					line: lineOf(item.line),
					name,
					note: textOf(item.content),
					span: spanOf(item.span),
				}),
			];
};

const readGroup = (item: unknown): DbGroup[] => {
	if (!isRecord(item)) return [];

	const name = textOf(item.name);

	return name === undefined
		? []
		: [
				said({
					color: textOf(item.color),
					name,
					note: textOf(item.note),
					span: spanOf(item.span),
					tables: listOf(item.tables).flatMap((table) => {
						const member = isRecord(table)
							? textOf(table.name)
							: undefined;

						return member === undefined || !isRecord(table)
							? []
							: [idOf(textOf(table.schemaName), member)];
					}),
				}),
			];
};

// which side of a relation holds the key of the other: the many, or the start of a pair
const foreignEnds = ({ from, kind, to }: DbRef): DbRefEnd[] => {
	if (kind === 'n-n') return [];

	return [kind === '1-n' ? to : from];
};

// what is known only once all is read: the columns that point elsewhere, the ones that are
// of an enum, and the group of each table
const tie = (schema: DbSchema) => {
	const tables = new Map(schema.tables.map((table) => [table.id, table]));
	const column = ({ column: name, table }: DbRefEnd) =>
		tables.get(table)?.columns.find((one) => one.name === name);

	for (const ref of schema.refs)
		for (const end of foreignEnds(ref)) {
			const found = column(end);

			if (found) found.isForeign = true;
		}

	for (const group of schema.groups ?? [])
		for (const id of group.tables) {
			const table = tables.get(id);

			if (table) table.group = group.name;
		}

	for (const table of schema.tables) {
		if (table.kind !== undefined) continue;

		for (const one of table.columns) {
			const id = enumId(one.type);

			// a type of the person: by its whole name, or by the one it has in its schema
			const own = [one.type, `${table.schema ?? ''}.${one.type}`]
				.map((name) => `type:${name}`)
				.find((name) => tables.has(name));
			const to = tables.has(id) ? id : own;

			if (to === undefined) continue;
			if (to === id) one.enum = id;

			schema.refs.push({
				from: { column: one.name, table: table.id },
				isSoft: true,
				kind: 'n-1',
				to: { column: '', table: to },
			});
		}
	}

	for (const { id, isAnimated, uses } of schema.tables)
		for (const name of uses ?? []) {
			const used = [
				name,
				...USABLE.map((kind) => `${kind}:${name}`),
			].find((one) => tables.has(one));

			if (used !== undefined && used !== id)
				schema.refs.push(
					said({
						from: { column: '', table: id },
						isAnimated,
						isSoft: true,
						isUse: true,
						kind: 'n-1' as const,
						to: { column: '', table: used },
					}),
				);
		}
};

/** What a routine may be made on, after the tables. */
const holds = (span: Span | undefined, at: number) =>
	span !== undefined && span[0] <= at && at < span[1];

// a setting is of the smallest thing it is written in: a relation, or a table
const mark = (schema: DbSchema, marks: readonly VdbmlMark[]) => {
	for (const { at, key, value } of marks) {
		if (key === 'tags') {
			const table = schema.tables.find(({ span }) => holds(span, at));

			if (table) table.tags = tagsIn(value);
		}
		if (key !== 'animate' || value !== 'true') continue;

		const own = schema.refs.filter(({ span }) => holds(span, at));
		const column = schema.tables
			.flatMap((table) =>
				table.columns.map(({ name, span }) => ({
					column: name,
					span,
					table: table.id,
				})),
			)
			.find(({ span }) => holds(span, at));
		// one written in a column has its settings beside it, and not in it
		const beside = schema.refs.filter(
			({ span }) =>
				span !== undefined && column && holds(column.span, span[0]),
		);

		for (const ref of own.length > 0 ? own : beside) ref.isAnimated = true;
	}
};

/**
 * Reads what `@dbml/core` gives for a parsed text (`database.export()`) into the tables
 * and relations a diagram is drawn from. Whatever does not have the expected shape is
 * skipped: it never throws.
 *
 * @param exported - the exported database, or anything else
 * @param own - what the text has that is only of `.vdbml`
 *
 * @returns the tables and their relations
 */
export const readDatabase = (
	exported: unknown,
	own?: {
		boxes: DbTable[];
		marks: readonly VdbmlMark[];
		tags: Record<string, string>;
	},
): DbSchema => {
	const result: DbSchema = { refs: [], tables: [] };

	if (!isRecord(exported)) return result;

	for (const schema of listOf(exported.schemas)) {
		if (!isRecord(schema)) continue;

		const name = textOf(schema.name);

		result.tables.push(
			...listOf(schema.tables).flatMap((table) => readTable(table, name)),
		);
		result.refs.push(...listOf(schema.refs).flatMap((ref) => readRef(ref)));
	}

	result.tables.push(
		...listOf(exported.enums).flatMap((item) => readEnum(item)),
		...listOf(exported.notes).flatMap((item) => readNote(item)),
		...(own?.boxes ?? []),
	);

	const groups = listOf(exported.tableGroups).flatMap((item) =>
		readGroup(item),
	);

	if (groups.length > 0) result.groups = groups;
	if (own && Object.keys(own.tags).length > 0) result.tags = own.tags;
	if (own) mark(result, own.marks);

	tie(result);

	return result;
};

/**
 * The marks of a column, after its type: what it must hold and how it is filled.
 *
 * @param column - the column
 *
 * @returns its marks, the shortest way they are written
 */
export const flagsOf = (column: DbColumn) =>
	[
		column.isNotNull && !column.isPrimary ? 'NN' : '',
		column.isUnique && !column.isPrimary ? 'U' : '',
		column.isIncrement ? 'AI' : '',
		column.isIndexed ? 'IX' : '',
	]
		.filter((mark) => mark !== '')
		.join(' ');

/**
 * The text of a note, in the lines that fit in its box.
 *
 * @param text - the text of the note
 *
 * @returns its lines
 */
export const noteLines = (text: string) => {
	const lines: string[] = [];

	for (const paragraph of text.split('\n')) {
		let line = '';

		for (const word of paragraph.split(/\s+/u)) {
			if (line !== '' && line.length + word.length + 1 > NOTE_CHARS) {
				lines.push(line);
				line = word;
			} else line = line === '' ? word : `${line} ${word}`;
		}

		lines.push(line);
	}

	return lines;
};

/**
 * The name a box is drawn with: the one of an enum or a note, the id of a table.
 *
 * @param table - the box
 *
 * @returns its name
 */
export const titleOf = (table: DbTable) =>
	table.kind === undefined ? table.id : table.name;

/** About how wide a tag is drawn. */
export const tagWidth = (tag: string) => Math.ceil(tag.length * 6.4) + 16;

const widthOf = (table: DbTable) => {
	if (table.kind === 'note') return NOTE_WIDTH;

	// the button that folds it, at the end of its head
	// and its icon, at the start of it
	const title = titleOf(table).length * CHAR_WIDTH + ROW_CHROME / 2 + 40;
	const rows = table.columns.map((column) => {
		const flags = flagsOf(column);

		return (
			(column.name.length + column.type.length) * CHAR_WIDTH +
			(flags === '' ? 0 : flags.length * FLAG_WIDTH + 8) +
			ROW_CHROME
		);
	});

	const tags = (table.tags ?? []).reduce(
		(sum, tag) => sum + tagWidth(tag) + 4,
		20,
	);

	return Math.ceil(Math.max(MIN_TABLE_WIDTH, title, tags, ...rows));
};

const heightOf = (table: DbTable, isFolded: boolean) => {
	if (isFolded) return HEADER_HEIGHT;

	if (table.kind === 'note')
		return (
			HEADER_HEIGHT + noteLines(table.note ?? '').length * NOTE_LINE + 12
		);

	return (
		HEADER_HEIGHT +
		table.columns.length * ROW_HEIGHT +
		(table.tags && table.tags.length > 0 ? TAGS_HEIGHT : 0)
	);
};

// the tables a table is related to, in the order its relations are written
const neighboursOf = (schema: DbSchema) => {
	const neighbours = new Map<string, Set<string>>(
		schema.tables.map((table) => [table.id, new Set<string>()]),
	);

	for (const { from, to } of schema.refs) {
		if (from.table === to.table) continue;

		const source = neighbours.get(from.table);
		const target = neighbours.get(to.table);

		if (source === undefined || target === undefined) continue;

		source.add(to.table);
		target.add(from.table);
	}

	return neighbours;
};

// the most related table first, and after each table the ones it is related to: tables
// that belong together are placed one after the other
const placingOrder = (schema: DbSchema): DbTable[] => {
	const neighbours = neighboursOf(schema);
	const degree = (id: string) => neighbours.get(id)?.size ?? 0;
	const position = new Map(
		schema.tables.map((table, index) => [table.id, index]),
	);
	const byDegree = (a: string, b: string) =>
		degree(b) - degree(a) ||
		(position.get(a) ?? 0) - (position.get(b) ?? 0);
	const tables = new Map(schema.tables.map((table) => [table.id, table]));
	const seen = new Set<string>();
	const order: DbTable[] = [];

	for (const start of [...tables.keys()].toSorted(byDegree)) {
		const queue = [start];

		for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
			const table = tables.get(id);

			if (seen.has(id) || table === undefined) continue;

			seen.add(id);
			order.push(table);
			queue.push(...[...(neighbours.get(id) ?? [])].toSorted(byDegree));
		}
	}

	return order;
};

// the tables of a group one after the other, where the first of them was: they are placed
// together, in one column
const byGroup = (order: DbTable[]): DbTable[][] => {
	const groups = new Map<string, DbTable[]>();
	const packs: DbTable[][] = [];

	for (const table of order) {
		const pack =
			table.group === undefined ? undefined : groups.get(table.group);

		if (pack) pack.push(table);
		else {
			const made = [table];

			if (table.group !== undefined) groups.set(table.group, made);

			packs.push(made);
		}
	}

	return packs;
};

const placeTables = (schema: DbSchema, folded: Set<string>): TableBox[] => {
	const order = placingOrder(schema);
	const count = Math.max(1, Math.ceil(Math.sqrt(order.length)));
	const columns = Array.from({ length: count }, () => ({
		boxes: [] as TableBox[],
		height: 0,
	}));

	// each table goes to the shortest column so far, the leftmost of them when several are
	for (const pack of byGroup(order)) {
		let shortest = columns[0];

		for (const column of columns)
			if (shortest === undefined || column.height < shortest.height)
				shortest = column;

		if (shortest === undefined) continue;

		const isGroup = pack[0]?.group !== undefined;

		// the name of a group is written over its first table
		if (isGroup) shortest.height += GROUP_HEAD;

		for (const table of pack) {
			const isFolded = folded.has(table.id);
			const height = heightOf(table, isFolded);

			shortest.boxes.push(
				said({
					height,
					isFolded: isFolded || undefined,
					lines:
						table.kind === 'note' && !isFolded
							? noteLines(table.note ?? '')
							: undefined,
					table,
					width: widthOf(table),
					x: 0,
					y: DIAGRAM_PADDING + shortest.height,
				}),
			);
			shortest.height += height + TABLE_GAP;
		}

		if (isGroup) shortest.height += GROUP_PAD;
	}

	let x = DIAGRAM_PADDING;

	for (const column of columns) {
		for (const box of column.boxes) box.x = x;

		if (column.boxes.length > 0)
			x += Math.max(...column.boxes.map((box) => box.width)) + COLUMN_GAP;
	}

	return columns.flatMap((column) => column.boxes);
};

const round = (value: number) => Math.round(value * 100) / 100;

const rowCentre = (box: TableBox, column: string) => {
	// the head stands for the whole box: of one that is folded, and of an enum
	if (column === '' || box.isFolded) return box.y + HEADER_HEIGHT / 2;

	const index = box.table.columns.findIndex(({ name }) => name === column);

	return index === -1
		? undefined
		: box.y + HEADER_HEIGHT + (index + 0.5) * ROW_HEIGHT;
};

// how far from the table the bar of a one is, how long a foot is and how wide it opens
const BAR_AT = 8;
const FOOT_LONG = 10;
const FOOT_WIDE = 5;
const RING_AT = 16;

const footOf = (
	{ x, y }: Point,
	side: -1 | 1,
	isMany: boolean,
	isOptional: boolean,
): RefFoot => {
	const out = (far: number) => round(x + side * far);
	const path = isMany
		? `M ${out(FOOT_LONG)} ${round(y)} L ${round(x)} ${round(y - FOOT_WIDE)} M ${out(FOOT_LONG)} ${round(y)} L ${round(x)} ${round(y + FOOT_WIDE)}`
		: `M ${out(BAR_AT)} ${round(y - FOOT_WIDE)} V ${round(y + FOOT_WIDE)}`;

	return isOptional ? { path, ring: { x: out(RING_AT), y } } : { path };
};

const drawRef = (
	ref: DbRef,
	boxes: Map<string, TableBox>,
	route: ReturnType<typeof router>,
): RefLine[] => {
	const source = boxes.get(ref.from.table);
	const target = boxes.get(ref.to.table);

	if (source === undefined || target === undefined) return [];

	const startY = rowCentre(source, ref.from.column);
	const endY = rowCentre(target, ref.to.column);

	if (startY === undefined || endY === undefined) return [];

	// 1 leaves a table by its right edge, -1 by its left one: each end faces the other
	// table, and two tables of one column are joined by a loop at their right
	let startSide: -1 | 1 = 1;
	let endSide: -1 | 1 = 1;

	if (source.x + source.width < target.x) endSide = -1;
	else if (target.x + target.width < source.x) startSide = -1;

	const start = {
		x: startSide === 1 ? source.x + source.width : source.x,
		y: startY,
	};
	const end = {
		x: endSide === 1 ? target.x + target.width : target.x,
		y: endY,
	};
	const path = roundedPath(
		route(
			{ ...start, side: startSide },
			{ ...end, side: endSide },
			`${ref.to.table} ${ref.to.column}`,
		),
	);
	const [fromLabel, toLabel] = ref.kind.split('-') as ['1' | 'n', '1' | 'n'];
	const [fromNone, toNone] = ref.optional ?? [false, false];

	return [
		{
			end,
			feet: [
				footOf(start, startSide, fromLabel === 'n', fromNone),
				footOf(end, endSide, toLabel === 'n', toNone),
			],
			path,
			ref,
			start,
			markers: [
				{
					label: fromLabel,
					x: start.x + startSide * MARKER_OFFSET,
					y: start.y - MARKER_OFFSET / 2,
				},
				{
					label: toLabel,
					x: end.x + endSide * MARKER_OFFSET,
					y: end.y - MARKER_OFFSET / 2,
				},
			],
		},
	];
};

/**
 * Places the tables and draws their relations. The same schema always gives the same
 * diagram: tables fill a grid of about as many columns as rows, related ones one after
 * the other, and each relation goes from the row of a column to the row of the other around
 * the tables between them. A relation whose table or column does not exist is left out.
 *
 * @param schema - the tables and their relations
 *
 * @returns where every table and relation is drawn, and how large the whole is
 */
export const layoutDiagram = (schema: DbSchema, layout?: DbLayout): Diagram => {
	const tables = placeTables(schema, new Set(layout?.folded));

	// where the person left a box, it is
	for (const box of tables) {
		const place = layout?.tables[box.table.id];

		if (place) Object.assign(box, { x: place.x, y: place.y });
	}

	const boxes = new Map(tables.map((box) => [box.table.id, box]));
	const groups = (schema.groups ?? []).flatMap((group): GroupZone[] => {
		const members = group.tables.flatMap((id) => boxes.get(id) ?? []);

		if (members.length === 0) return [];

		const x = Math.min(...members.map((box) => box.x)) - GROUP_PAD;
		const y = Math.min(...members.map((box) => box.y)) - GROUP_HEAD;

		return [
			{
				group,
				x,
				y,
				height:
					Math.max(...members.map((box) => box.y + box.height)) +
					GROUP_PAD -
					y,
				width:
					Math.max(...members.map((box) => box.x + box.width)) +
					GROUP_PAD -
					x,
			},
		];
	});
	const all = [...tables, ...groups];
	const route = router(tables);
	const right = Math.max(0, ...all.map((box) => box.x + box.width));
	const bottom = Math.max(0, ...all.map((box) => box.y + box.height));
	// a box dragged before the start takes the start with it
	const x = Math.min(0, ...all.map((box) => box.x - DIAGRAM_PADDING));
	const y = Math.min(0, ...all.map((box) => box.y - DIAGRAM_PADDING));

	return {
		groups,
		height: bottom + DIAGRAM_PADDING - y,
		refs: schema.refs.flatMap((ref) => drawRef(ref, boxes, route)),
		tables,
		// a loop at the right of the last column needs room of its own
		width: right + (tables.length > 0 ? COLUMN_GAP : DIAGRAM_PADDING) - x,
		x,
		y,
	};
};

/**
 * Reads where the boxes of a diagram were left, from the file kept beside it. Whatever
 * does not have the expected shape is skipped: it never throws.
 *
 * @param text - the text of that file
 *
 * @returns where each box is, and the ones that are folded
 */
export const readLayout = (text: string): DbLayout => {
	const layout: DbLayout = { folded: [], tables: {} };
	let read: unknown;

	try {
		read = JSON.parse(text);
	} catch {
		return layout;
	}

	if (!isRecord(read)) return layout;

	if (isRecord(read.tables))
		for (const [id, place] of Object.entries(read.tables))
			if (
				isRecord(place) &&
				typeof place.x === 'number' &&
				typeof place.y === 'number'
			)
				layout.tables[id] = { x: place.x, y: place.y };

	layout.folded = listOf(read.folded).filter(
		(id): id is string => typeof id === 'string',
	);

	return layout;
};

/**
 * Writes where the boxes of a diagram are as the file kept beside it: whole numbers and
 * the ids in order, so two people who move a box change one line each, and nothing of a
 * box the text no longer has.
 *
 * @param layout - where each box is, and the ones that are folded
 * @param schema - what the text has
 *
 * @returns the text of the file
 */
export const writeLayout = (layout: DbLayout, schema: DbSchema) => {
	const known = new Set(schema.tables.map(({ id }) => id));
	const tables = Object.fromEntries(
		Object.entries(layout.tables)
			.filter(([id]) => known.has(id))
			.toSorted(([a], [b]) => a.localeCompare(b))
			.map(([id, { x, y }]) => [
				id,
				{ x: Math.round(x), y: Math.round(y) },
			]),
	);
	const folded = layout.folded.filter((id) => known.has(id)).toSorted();

	return `${JSON.stringify(
		{ version: 1, tables, ...(folded.length > 0 ? { folded } : {}) },
		null,
		'\t',
	)}\n`;
};

/** A table, or one of its columns, that has what is looked for. */
export interface DbMatch {
	table: string;
	column?: string;
}

/**
 * Looks for a text in the names of the boxes and of their columns, whatever its case.
 *
 * @param schema - the tables and their relations
 * @param sought - what is looked for
 *
 * @returns what has it, in the order it is written
 */
export const findInSchema = (schema: DbSchema, sought: string): DbMatch[] => {
	const text = sought.trim().toLowerCase();

	if (text === '') return [];

	return schema.tables.flatMap((table) => [
		...(titleOf(table).toLowerCase().includes(text)
			? [{ table: table.id }]
			: []),
		...table.columns
			.filter(({ name }) => name.toLowerCase().includes(text))
			.map(({ name }) => ({ column: name, table: table.id })),
	]);
};

/**
 * A table and the ones it is related to.
 *
 * @param schema - the tables and their relations
 * @param table - the id of the table
 *
 * @returns the ids of them all
 */
export const around = (schema: DbSchema, table: string) =>
	new Set([
		table,
		...schema.refs.flatMap(({ from, to }) => {
			if (from.table === table) return [to.table];

			return to.table === table ? [from.table] : [];
		}),
	]);

/**
 * Says what was wrong with a text, from what `@dbml/core` throws for it: where the first
 * problem is (`line:column`) and its message.
 *
 * @param error - what the parser threw
 *
 * @returns the reason, in the words of the parser
 */
export const readParseError = (error: unknown): string => {
	const [first] = isRecord(error) ? listOf(error.diags) : [];

	if (!isRecord(first))
		return error instanceof Error ? error.message : String(error);

	const message = textOf(first.message) ?? '';
	const start = isRecord(first.location) ? first.location.start : undefined;

	if (!isRecord(start) || typeof start.line !== 'number') return message;

	const column = typeof start.column === 'number' ? `:${start.column}` : '';

	return `${start.line}${column} ${message}`;
};

/**
 * The box a line of the text is written in, and the column that line writes.
 *
 * @param schema - the tables and their relations
 * @param line - the line, from one
 *
 * @returns the id of the box, and the name of the column; nothing between two of them
 */
export const boxAtLine = (
	schema: DbSchema,
	line: number,
): { table: string; column?: string } | undefined => {
	const table = schema.tables.find(
		(one) =>
			one.line !== undefined &&
			one.line <= line &&
			line <= (one.endLine ?? one.line),
	);

	return (
		table &&
		said({
			column: table.columns.find((column) => column.line === line)?.name,
			table: table.id,
		})
	);
};

/**
 * Whether a relation touches a table.
 *
 * @param ref - the relation
 * @param table - the id of the table
 *
 * @returns `true` when one of its ends is the table
 */
export const touches = (ref: DbRef, table: string) =>
	ref.from.table === table || ref.to.table === table;
