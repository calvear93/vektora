import {
	type DbColumn,
	type DbRef,
	type DbRefEnd,
	type DbRefKind,
	type DbSchema,
	type DbTable,
} from './dbml.model.ts';
import { DbmlError, parseDbml, renamedTable } from './dbml.parse.ts';
import {
	nameAt,
	nextWritten,
	pastClose,
	pastOne,
	quoteName,
	quotePath,
	quoteText,
	type Settings,
	settingsAt,
	type Span,
	type TextChange,
} from './dbml.scan.ts';
import {
	readVdbml,
	VDBML_KINDS,
	VDBML_WORDS,
	type VdbmlKind,
} from './vdbml.model.ts';

/*
 * What is done to a diagram, as changes of its text: only what the person touched is
 * written, and its comments, its order and its room stay. The text is the truth: the
 * drawing is read from it again after each change.
 */

export type BoxKind = 'enum' | 'note' | 'table' | VdbmlKind;

export type ColumnFlag = 'increment' | 'not null' | 'pk' | 'unique';

/** One thing that is done to a diagram. */
export type DbmlEdit =
	| { do: 'add'; kind: BoxKind; name: string; schema?: string; text?: string }
	| { color: string | null; do: 'color'; ids: readonly string[] }
	| { column: string; do: 'column.add'; id: string; type?: string }
	| {
			column: string;
			do: 'column.flag';
			flag: ColumnFlag;
			id: string;
			isOn: boolean;
	  }
	| { before?: string; column: string; do: 'column.move'; id: string }
	| { column: string; do: 'column.remove'; id: string }
	| { column: string; do: 'column.rename'; id: string; name: string }
	| {
			column: string;
			do: 'column.set';
			id: string;
			key: 'default' | 'note';
			/** As it is written for a default, as it reads for a note. */
			value: string;
	  }
	| { column: string; do: 'column.type'; id: string; type: string }
	| { do: 'animate'; id: string; isOn: boolean }
	| { do: 'body'; id: string; text: string }
	| { do: 'duplicate'; id: string; name: string }
	| { do: 'group'; ids: readonly string[]; name: string | null }
	| { color: string | null; do: 'group.color'; name: string }
	| { do: 'group.remove'; name: string }
	| { do: 'group.rename'; name: string; to: string }
	| { do: 'note'; id: string; text: string }
	| { do: 'ref.add'; from: DbRefEnd; kind: DbRefKind; to: DbRefEnd }
	| { do: 'ref.kind'; kind: DbRefKind; ref: DbRef }
	| { do: 'ref.remove'; ref: DbRef }
	| {
			do: 'ref.set';
			key: 'animate' | 'color' | 'delete' | 'update';
			ref: DbRef;
			value: string | null;
	  }
	| { do: 'remove'; ids: readonly string[] }
	| { do: 'rename'; id: string; name: string; schema?: string }
	| { do: 'tags'; id: string; tags: readonly string[] }
	| { do: 'uses'; id: string; names: readonly string[] };

/** What an edit left. */
export interface Edited {
	/** What the text says now. */
	schema: DbSchema;
	text: string;
	/** The box that was made, or the one that has another name. */
	id?: string;
	/** The id it had. */
	was?: string;
}

/** Why an edit was not made, by what the interface says of it. */
export class EditRefused extends Error {
	override name = 'EditRefused';

	readonly why: 'empty' | 'gone' | 'taken';

	constructor(why: 'empty' | 'gone' | 'taken') {
		super(why);
		this.why = why;
	}
}

const isOwnKind = (kind: BoxKind | undefined): kind is VdbmlKind =>
	(VDBML_KINDS as readonly string[]).includes(kind ?? '');

/**
 * Whether an edit needs what a plain DBML has no words for.
 *
 * @param edit - the edit
 *
 * @returns whether its file has to be a `.vdbml`
 */
export const needsVdbml = (edit: DbmlEdit) => {
	const ids =
		'ids' in edit ? edit.ids : 'id' in edit ? [edit.id] : ([] as string[]);

	return (
		(edit.do === 'add' && isOwnKind(edit.kind)) ||
		(edit.do === 'tags' && edit.tags.length > 0) ||
		edit.do === 'animate' ||
		(edit.do === 'ref.set' && edit.key === 'animate') ||
		ids.some((id) => isOwnKind(id.split(':')[0] as BoxKind))
	);
};

const lineStart = (text: string, at: number) =>
	text.lastIndexOf('\n', at - 1) + 1;

const lineEnd = (text: string, at: number) => {
	const end = text.indexOf('\n', at);

	return end === -1 ? text.length : end;
};

/** The whole lines something is written on, when nothing else is on them. */
const wholeLines = (text: string, [from, to]: Span): Span | undefined => {
	const start = lineStart(text, from);
	const end = lineEnd(text, to);

	return text.slice(start, from).trim() === '' &&
		/^\s*(?:\/\/.*)?$/u.test(text.slice(to, end))
		? [start, Math.min(text.length, end + 1)]
		: undefined;
};

const removal = (text: string, span: Span): TextChange => {
	const [from, to] = wholeLines(text, span) ?? span;

	return { from, insert: '', to };
};

// a block goes with the empty line that parts it from the next one
const blockRemoval = (text: string, span: Span): TextChange => {
	const { from, to } = removal(text, span);
	const room = /^(?:[\t ]*\r?\n)+/u.exec(text.slice(to))?.[0].length ?? 0;

	return { from, insert: '', to: to + room };
};

interface Head {
	/** Where its name is; none in a relation without one. */
	name?: NonNullable<ReturnType<typeof nameAt>>;
	/** The place of the `{` or the `:`. */
	open: number;
	/** Where its settings would go. */
	settingsAt: number;
	settings?: Settings;
	/** Its short name, with the word before it. */
	alias?: Span;
}

const headAt = (text: string, from: number): Head => {
	const word = /^\w+/u.exec(text.slice(from))?.[0].length ?? 0;
	let at = nextWritten(text, from + word);
	const name = nameAt(text, at);

	if (name) at = name.span[1];

	const [as = ''] =
		/^\s+as\s+(?:"[^"]*"|[\p{L}\p{N}_]+)/iu.exec(text.slice(at)) ?? [];
	const alias: Span | undefined =
		as === '' ? undefined : [at, at + as.length];

	at += as.length;

	const place = at;

	at = nextWritten(text, at);

	const settings = text[at] === '[' ? settingsAt(text, at) : undefined;

	if (settings) at = nextWritten(text, settings.span[1]);

	return {
		open: at,
		settingsAt: place,
		...(alias && { alias }),
		...(name && { name }),
		...(settings && { settings }),
	};
};

/** What sets one of the settings of something, or takes it away. */
const setting = (
	settings: Settings | undefined,
	at: number,
	keys: readonly string[],
	written: string | null,
): TextChange[] => {
	const items = settings?.items ?? [];
	const index = items.findIndex(({ key }) => keys.includes(key));
	const found = items[index];

	if (!settings || items.length === 0)
		return written === null
			? []
			: [
					settings
						? {
								from: settings.span[0],
								insert: `[${written}]`,
								to: settings.span[1],
							}
						: { from: at, insert: ` [${written}]`, to: at },
				];
	if (!found) {
		const end = items.at(-1)?.span[1] ?? at;

		return written === null
			? []
			: [{ from: end, insert: `, ${written}`, to: end }];
	}
	if (written !== null)
		return [{ from: found.span[0], insert: written, to: found.span[1] }];
	// the last one takes its brackets with it, and the room before them
	if (items.length === 1)
		return [
			{
				from: Math.min(at, settings.span[0]),
				insert: '',
				to: settings.span[1],
			},
		];

	const before = items[index - 1];

	return [
		before
			? { from: before.span[1], insert: '', to: found.span[1] }
			: {
					from: found.span[0],
					insert: '',
					to: items[index + 1]?.span[0] ?? found.span[1],
				},
	];
};

const spanOf = (one: { span?: Span } | undefined): Span => {
	if (!one?.span) throw new EditRefused('gone');

	return one.span;
};

const boxOf = (schema: DbSchema, id: string) => {
	const box = schema.tables.find((table) => table.id === id);

	if (!box) throw new EditRefused('gone');

	return box;
};

const columnOf = (box: DbTable, name: string) => {
	const column = box.columns.find((one) => one.name === name);

	if (!column) throw new EditRefused('gone');

	return column;
};

interface ColumnParts {
	name: Span;
	settings?: Settings;
	settingsAt: number;
	type: Span;
}

const partsOf = (text: string, box: DbTable, column: DbColumn): ColumnParts => {
	const [from, to] = spanOf(column);

	if (box.kind === 'trigger')
		return { name: [from, to], settingsAt: to, type: [to, to] };
	if (column.isField) {
		const value =
			from + (/^\w+\s*:\s*/u.exec(text.slice(from, to))?.[0].length ?? 0);

		return { name: [from, from], settingsAt: to, type: [value, to] };
	}

	const way =
		column.direction === undefined
			? 0
			: (/^\w+\s+/u.exec(text.slice(from, to))?.[0].length ?? 0);
	const start = from + way;
	const name =
		column.direction === 'returns'
			? ([start, start] as Span)
			: (nameAt(text, start)?.span ?? [start, start]);
	const typeAt = Math.min(to, nextWritten(text, name[1]));
	const open = text.slice(name[1], to).search(/\s\[/u);
	const settings =
		open === -1 ? undefined : settingsAt(text, name[1] + open + 1);
	const end =
		open === -1
			? name[1] + text.slice(name[1], to).trimEnd().length
			: name[1] + text.slice(name[1], name[1] + open).trimEnd().length;

	return {
		name,
		settingsAt: end,
		type: [
			Math.min(typeAt, Math.max(end, name[1])),
			Math.max(end, name[1]),
		],
		...(settings && { settings }),
	};
};

const FLAGS: Record<ColumnFlag, readonly string[]> = {
	increment: ['increment'],
	'not null': ['not null'],
	pk: ['pk', 'primary key'],
	unique: ['unique'],
};

// the names one after another in a list, or in a block: each with where it is
const namesIn = (text: string, [from, to]: Span) => {
	const names: Array<NonNullable<ReturnType<typeof nameAt>>> = [];

	for (
		let at = nextWritten(text, from);
		at < to;
		at = nextWritten(text, at)
	) {
		if (text[at] === '[') {
			at = pastClose(text, at);
			continue;
		}

		const name = nameAt(text, at);

		if (name) names.push(name);
		at = name ? name.span[1] : pastOne(text, at);
	}

	return names;
};

const idOf = (parts: readonly string[]) =>
	parts
		.filter((part, at) => at > 0 || parts.length === 1 || part !== 'public')
		.join('.');

/** The ends of a relation, its sign and its settings, where they are written. */
const relationOf = (text: string, [from, to]: Span) => {
	const head = /^ref\s*:/iu.test(text.slice(from))
		? { open: text.indexOf(':', from) }
		: headAt(text, from);
	const endAt = (start: number) => {
		const name = nameAt(text, start);
		const last = name?.span[1] ?? start;
		// `table.(a, b)`: the dot is before the list
		const list = /^\.?\s*\(/u.exec(text.slice(last));
		const end = list ? pastClose(text, last + list[0].length - 1) : last;

		return {
			columns: list
				? namesIn(text, [last + list[0].length, end - 1])
				: [],
			name,
			span: [start, end] as Span,
		};
	};
	const first = endAt(nextWritten(text, head.open + 1));
	const signAt = nextWritten(text, first.span[1]);
	const sign = /^\??(?:<>|[-<>])\??/u.exec(text.slice(signAt, to))?.[0] ?? '';
	const second = endAt(nextWritten(text, signAt + sign.length));
	const open = nextWritten(text, second.span[1]);
	const settings =
		text[open] === '[' && open < to ? settingsAt(text, open) : undefined;

	return {
		ends: [first, second] as const,
		settings,
		settingsAt: second.span[1],
		sign: [signAt, signAt + sign.length] as Span,
	};
};

// `[ref: > a.id]`, and not a `Ref` of its own
const isInline = (text: string, [from]: Span) =>
	/[,[]\s*$/u.test(text.slice(0, from));

const SIGNS: Record<DbRefKind, string> = {
	'1-1': '-',
	'1-n': '<',
	'n-1': '>',
	'n-n': '<>',
};

const pathOf = (box: DbTable) =>
	quotePath(
		box.kind === undefined
			? [...(box.schema === undefined ? [] : [box.schema]), box.name]
			: box.name.split('.'),
	);

const refsAt = (schema: DbSchema, { span }: DbRef) =>
	schema.refs.filter((ref) => ref.span?.[0] === span?.[0]);

const writtenRef = (schema: DbSchema, given: DbRef) => {
	// the side of the many first, as they are most often written
	const ref: DbRef =
		given.kind === '1-n'
			? {
					...given,
					from: given.to,
					kind: 'n-1',
					optional: given.optional && [
						given.optional[1],
						given.optional[0],
					],
					to: given.from,
				}
			: given;
	const [from, to] = [ref.from, ref.to].map(
		({ column, table }) =>
			`${pathOf(boxOf(schema, table))}.${quoteName(column)}`,
	);
	const [first, last] = ref.optional ?? [false, false];
	const settings = [
		ref.onDelete === undefined ? '' : `delete: ${ref.onDelete}`,
		ref.onUpdate === undefined ? '' : `update: ${ref.onUpdate}`,
		ref.color === undefined ? '' : `color: ${ref.color}`,
		ref.isAnimated ? 'animate: true' : '',
	].filter((one) => one !== '');
	const said = settings.length > 0 ? ` [${settings.join(', ')}]` : '';

	return `Ref: ${from} ${first ? '?' : ''}${SIGNS[ref.kind]}${last ? '?' : ''} ${to}${said}`;
};

const append = (text: string, block: string): TextChange => {
	const end = text.trimEnd().length;

	return {
		from: end,
		insert: `${end === 0 ? '' : '\n\n'}${block}\n`,
		to: text.length,
	};
};

const refRemoval = (
	text: string,
	schema: DbSchema,
	ref: DbRef,
): TextChange[] => {
	const span = spanOf(ref);

	if (!isInline(text, span)) {
		const lines = removal(text, span);

		return [lines];
	}

	const owner = schema.tables
		.flatMap((box) => box.columns.map((column) => ({ box, column })))
		.find(
			({ column }) =>
				column.span &&
				column.span[0] <= span[0] &&
				span[0] < column.span[1],
		);

	if (!owner) throw new EditRefused('gone');

	const { settings, settingsAt: at } = partsOf(text, owner.box, owner.column);

	if (!settings) throw new EditRefused('gone');

	// only this one: a column may have several
	const own = settings.items.map((item) =>
		item.span[0] === span[0] ? { ...item, key: '\0' } : item,
	);

	return setting({ ...settings, items: own }, at, ['\0'], null);
};

// a relation written in a column has no settings of its own: it is written apart
const changeRef = (
	text: string,
	schema: DbSchema,
	ref: DbRef,
	next: Partial<DbRef>,
	inPlace: () => TextChange[],
) =>
	isInline(text, spanOf(ref))
		? [
				...refRemoval(text, schema, ref),
				append(text, writtenRef(schema, { ...ref, ...next })),
			]
		: inPlace();

const templateOf = (kind: BoxKind, path: string, given: string | undefined) => {
	const code = (body: string) => `  body: \`\`\`sql\n    ${body}\n  \`\`\``;
	const rows: Record<BoxKind, string> = {
		enum: `  ${quoteName(given ?? 'value')}`,
		function: `  in value int\n  returns int\n${code('SELECT 1;')}`,
		note: `  ${quoteText(given ?? '')}`,
		procedure: `  in value int\n${code('SELECT 1;')}`,
		sequence: '  start: 1\n  increment: 1',
		table: '  id bigint [pk]',
		trigger: `  after insert\n${code('SELECT 1;')}`,
		type: '  base: varchar(20)',
		view: `  value int\n${code('SELECT 1 AS value')}`,
	};
	const word = isOwnKind(kind)
		? VDBML_WORDS[kind]
		: { enum: 'Enum', note: 'Note', table: 'Table' }[kind];

	return `${word} ${path} {\n${rows[kind]}\n}`;
};

// one more line at the end of a block
const beforeClose = (text: string, [, to]: Span, line: string): TextChange => {
	const close = to - 1;
	const start = lineStart(text, close);
	const isAlone = text.slice(start, close).trim() === '';

	return isAlone
		? { from: start, insert: `  ${line}\n`, to: start }
		: { from: close, insert: `\n  ${line}\n`, to: close };
};

// sets, or takes away, what a box of this format has with a name and a value
const fieldChange = (
	text: string,
	box: DbTable,
	key: string,
	written: string | null,
): TextChange[] => {
	const span = spanOf(box);
	const own = readVdbml(text, true).boxes.find(
		(one) => one.span[0] === span[0],
	);
	const field = own?.fields[key];

	if (field)
		return written === null
			? [removal(text, field.span)]
			: [
					{
						from: field.span[0],
						insert: `${key}: ${written}`,
						to: field.span[1],
					},
				];
	if (written === null) return [];

	return [beforeClose(text, span, `${key}: ${written}`)];
};

const boxChange = (
	text: string,
	box: DbTable,
	key: string,
	value: string | null,
) => {
	const head = headAt(text, spanOf(box)[0]);

	return setting(
		head.settings,
		head.settingsAt,
		[key.toLowerCase()],
		value === null ? null : `${key}: ${value}`,
	);
};

// the names of the columns of this type, when it goes by another
const typeRenames = (
	text: string,
	schema: DbSchema,
	box: DbTable,
	path: string,
): TextChange[] => {
	const parts = box.name.split('.');
	const alone = parts.at(-1);

	return schema.tables.flatMap((table) =>
		table.columns
			.filter(
				({ isField, type }) =>
					!isField &&
					(type === box.name ||
						(parts.length > 1 &&
							table.schema === parts[0] &&
							type === alone)),
			)
			.map((column): TextChange => {
				const { type } = partsOf(text, table, column);

				return { from: type[0], insert: path, to: type[1] };
			}),
	);
};

// what is made on a box says its name: `uses: [sales.bills]`
const renamesOfUses = (
	text: string,
	isExtended: boolean,
	name: string,
	path: string | null,
): TextChange[] =>
	readVdbml(text, isExtended).boxes.flatMap(({ fields }) =>
		[fields.uses, fields.on].flatMap((field) => {
			if (!field) return [];

			const from = text.indexOf(':', field.span[0]) + 1;
			const open = nextWritten(text, from);
			const isList = text[open] === '[';
			const names = namesIn(text, [
				isList ? open + 1 : open,
				isList ? field.span[1] - 1 : field.span[1],
			]);

			if (!names.some(({ parts }) => idOf(parts) === name)) return [];
			if (path !== null)
				return names
					.filter(({ parts }) => idOf(parts) === name)
					.map(({ span }) => ({
						from: span[0],
						insert: path,
						to: span[1],
					}));

			const kept = names.filter(({ parts }) => idOf(parts) !== name);

			return kept.length === 0
				? [removal(text, field.span)]
				: [
						{
							from: open,
							insert: `[${kept.map(({ span }) => text.slice(...span)).join(', ')}]`,
							to: field.span[1],
						},
					];
		}),
	);

const groupMembers = (text: string, group: { span?: Span }) => {
	const span = spanOf(group);
	const { open } = headAt(text, span[0]);

	return {
		members: namesIn(text, [open + 1, span[1] - 1]),
		span,
	};
};

const aliased = (schema: DbSchema, id: string) =>
	schema.tables.find(({ alias }) => alias === id)?.id ?? id;

const leaveGroups = (
	text: string,
	schema: DbSchema,
	ids: readonly string[],
): TextChange[] =>
	(schema.groups ?? []).flatMap((group) => {
		const { members, span } = groupMembers(text, group);
		const isOut = ({ parts }: { parts: string[] }) =>
			ids.includes(aliased(schema, idOf(parts)));

		// a group with nothing in it is not drawn: it goes too
		return members.length > 0 && members.every(isOut)
			? [blockRemoval(text, span)]
			: members.filter(isOut).map((one) => removal(text, one.span));
	});

const columnRenames = (
	text: string,
	schema: DbSchema,
	box: DbTable,
	column: string,
	written: string,
): TextChange[] => {
	const spans: Span[] = [];
	const [from, to] = spanOf(box);
	const seen = new Set<number>();

	for (const ref of schema.refs) {
		if (!ref.span || seen.has(ref.span[0])) continue;

		seen.add(ref.span[0]);

		const inline = isInline(text, ref.span);
		const { ends } = relationOf(text, ref.span);
		// the one of a column says only the other end, after its sign
		const first = inline
			? [endOfInline(text, ref.span)]
			: [ends[0], ends[1]];

		for (const end of first) {
			if (!end?.name) continue;

			const { parts, spans: places } = end.name;
			const hasList = end.columns.length > 0;
			const table = idOf(hasList ? parts : parts.slice(0, -1));

			if (aliased(schema, table) !== box.id) continue;
			if (hasList)
				spans.push(
					...end.columns
						.filter((one) => one.parts[0] === column)
						.map((one) => one.span),
				);
			else if (parts.at(-1) === column) {
				const last = places.at(-1);

				if (last) spans.push(last);
			}
		}
	}

	const index = /\bindexes\s*\{/giu;

	index.lastIndex = from;

	const block = index.exec(text);

	if (block && block.index < to) {
		const open = block.index + block[0].length;

		spans.push(
			...namesIn(text, [open, pastClose(text, open - 1) - 1])
				.filter(
					({ parts }) => parts.length === 1 && parts[0] === column,
				)
				.map(({ span }) => span),
		);
	}

	return spans.map(([start, end]) => ({
		from: start,
		insert: written,
		to: end,
	}));
};

function endOfInline(text: string, [from, to]: Span) {
	const value = /^ref\s*:\s*\??(?:<>|[-<>])\??\s*/iu.exec(
		text.slice(from, to),
	);
	const at = from + (value?.[0].length ?? 0);
	const name = nameAt(text, at);

	return { columns: [] as Array<NonNullable<typeof name>>, name };
}

const wanted = (name: string) => {
	const clean = name.trim();

	if (clean === '') throw new EditRefused('empty');

	return clean;
};

const idFor = (kind: BoxKind, parts: readonly string[]) =>
	kind === 'table' ? idOf(parts) : `${kind}:${idOf(parts)}`;

const rename = (
	text: string,
	isExtended: boolean,
	schema: DbSchema,
	{ id, name, schema: into }: Extract<DbmlEdit, { do: 'rename' }>,
): { changes: TextChange[]; id: string } => {
	const box = boxOf(schema, id);
	const kind = box.kind ?? 'table';
	const old =
		kind === 'table'
			? [...(box.schema === undefined ? [] : [box.schema]), box.name]
			: box.name.split('.');
	const space = (into ?? (old.length > 1 ? old[0] : '') ?? '').trim();
	const parts = [
		...(space === '' || space === 'public' || kind === 'note'
			? []
			: [space]),
		wanted(name),
	];
	const next = idFor(kind, parts);

	if (next === id) return { changes: [], id };
	if (schema.tables.some((one) => one.id === next))
		throw new EditRefused('taken');

	const path = quotePath(parts);
	const uses = renamesOfUses(
		text,
		isExtended,
		kind === 'table' ? id : box.name,
		path,
	);

	if (kind === 'table') {
		const changes = renamedTable(
			text,
			isExtended,
			{ schema: box.schema ?? 'public', table: box.name },
			{
				schema: parts.length > 1 ? (parts[0] ?? '') : 'public',
				table: parts.at(-1) ?? '',
			},
		);

		if (changes.length === 0) throw new EditRefused('taken');

		return { changes: [...changes, ...uses], id: next };
	}

	const head = headAt(text, spanOf(box)[0]);

	if (!head.name) throw new EditRefused('gone');

	return {
		id: next,
		changes: [
			{ from: head.name.span[0], insert: path, to: head.name.span[1] },
			...(kind === 'enum' || kind === 'type'
				? typeRenames(text, schema, box, path)
				: []),
			...uses,
		],
	};
};

const addColumn = (
	text: string,
	box: DbTable,
	{ column, type }: Extract<DbmlEdit, { do: 'column.add' }>,
): TextChange => {
	const isRoutine = box.kind === 'function' || box.kind === 'procedure';
	const written = [
		isRoutine ? 'in' : '',
		box.kind === 'trigger' ? column : quoteName(column),
		box.kind === 'enum' || box.kind === 'trigger'
			? ''
			: (type ?? 'varchar(50)'),
	]
		.filter((part) => part !== '')
		.join(' ');
	// what a function gives is the last thing it says
	const last = box.columns.findLast(
		({ direction, span }) => direction !== 'returns' && span !== undefined,
	);

	if (last) {
		const [from, to] = spanOf(last);
		const line = wholeLines(text, [from, to]);

		if (!line) return { from: to, insert: `\n  ${written}`, to };

		const room = text.slice(line[0], from);
		const end =
			lineEnd(text, to) - (text[lineEnd(text, to) - 1] === '\r' ? 1 : 0);

		return { from: end, insert: `\n${room}${written}`, to: end };
	}

	const { open } = headAt(text, spanOf(box)[0]);

	return { from: open + 1, insert: `\n  ${written}`, to: open + 1 };
};

const moveColumn = (
	text: string,
	box: DbTable,
	column: string,
	before: string | undefined,
): TextChange[] => {
	const own = wholeLines(text, spanOf(columnOf(box, column)));

	if (!own || column === before) return [];

	const written = text.slice(...own).replace(/\r?\n$/u, '');

	if (before !== undefined) {
		const place = wholeLines(text, spanOf(columnOf(box, before)));

		if (!place || place[0] === own[1]) return [];

		return [
			{ from: own[0], insert: '', to: own[1] },
			{ from: place[0], insert: `${written}\n`, to: place[0] },
		];
	}

	const last = box.columns.findLast(({ span }) => span !== undefined);
	const place = last && wholeLines(text, spanOf(last));

	if (!place || last.name === column) return [];

	return [
		{ from: own[0], insert: '', to: own[1] },
		{ from: place[1], insert: `${written}\n`, to: place[1] },
	];
};

const removeBoxes = (
	text: string,
	isExtended: boolean,
	schema: DbSchema,
	ids: readonly string[],
): TextChange[] => {
	const boxes = ids.map((id) => boxOf(schema, id));
	const isIn = (at: number) =>
		boxes.some(({ span }) => span && span[0] <= at && at < span[1]);
	const refs = schema.refs.filter(
		({ from, isSoft, span, to }) =>
			!isSoft &&
			span &&
			!isIn(span[0]) &&
			(ids.includes(from.table) || ids.includes(to.table)),
	);
	const seen = new Set<number | undefined>();

	return [
		...boxes.map((box) => blockRemoval(text, spanOf(box))),
		...refs
			.filter(({ span }) => {
				const isNew = !seen.has(span?.[0]);

				seen.add(span?.[0]);

				return isNew;
			})
			.flatMap((ref) => refRemoval(text, schema, ref)),
		...leaveGroups(text, schema, ids),
		...boxes.flatMap((box) =>
			renamesOfUses(
				text,
				isExtended,
				box.kind === undefined ? box.id : box.name,
				null,
			),
		),
	];
};

const columnEdit = (
	text: string,
	schema: DbSchema,
	edit: Extract<DbmlEdit, { column: string }>,
): TextChange[] => {
	const box = boxOf(schema, edit.id);

	if (edit.do === 'column.add') {
		if (box.columns.some(({ name }) => name === wanted(edit.column)))
			throw new EditRefused('taken');

		return [addColumn(text, box, edit)];
	}
	if (edit.do === 'column.move')
		return moveColumn(text, box, edit.column, edit.before);

	const column = columnOf(box, edit.column);
	const parts = partsOf(text, box, column);

	switch (edit.do) {
		case 'column.flag': {
			const written = FLAGS[edit.flag][0] ?? '';

			return setting(
				parts.settings,
				parts.settingsAt,
				FLAGS[edit.flag],
				edit.isOn ? written : null,
			);
		}
		case 'column.remove': {
			const refs = schema.refs.filter(
				({ from, isSoft, span, to }) =>
					!isSoft &&
					span &&
					// the ones written in it go with it
					!(
						column.span &&
						column.span[0] <= span[0] &&
						span[0] < column.span[1]
					) &&
					[from, to].some(
						(end) =>
							end.table === box.id && end.column === column.name,
					),
			);

			return [
				removal(text, spanOf(column)),
				...refs.flatMap((ref) => refRemoval(text, schema, ref)),
			];
		}
		case 'column.rename': {
			const name = wanted(edit.name);

			if (name === column.name) return [];
			if (box.columns.some((one) => one.name === name))
				throw new EditRefused('taken');

			const written = box.kind === 'trigger' ? name : quoteName(name);

			return [
				{ from: parts.name[0], insert: written, to: parts.name[1] },
				...(box.kind === undefined
					? columnRenames(text, schema, box, column.name, written)
					: []),
			];
		}
		case 'column.set': {
			const value =
				edit.key === 'note' ? quoteText(edit.value) : edit.value.trim();

			return setting(
				parts.settings,
				parts.settingsAt,
				[edit.key],
				edit.value.trim() === '' ? null : `${edit.key}: ${value}`,
			);
		}
		case 'column.type': {
			const [from, to] = parts.type;
			const type = wanted(edit.type);

			return [
				{
					from,
					insert: from === parts.name[1] ? ` ${type}` : type,
					to,
				},
			];
		}
	}
};

const refEdit = (
	text: string,
	schema: DbSchema,
	edit: Extract<DbmlEdit, { ref: DbRef }>,
): TextChange[] => {
	const [ref] = refsAt(schema, edit.ref);

	if (!ref) throw new EditRefused('gone');
	if (edit.do === 'ref.remove') return refRemoval(text, schema, ref);
	if (edit.do === 'ref.kind')
		return changeRef(
			text,
			schema,
			ref,
			{ kind: edit.kind, optional: undefined },
			() => {
				const { sign } = relationOf(text, spanOf(ref));

				return [
					{ from: sign[0], insert: SIGNS[edit.kind], to: sign[1] },
				];
			},
		);

	const { key, value } = edit;
	const next: Partial<DbRef> = {
		animate: { isAnimated: value !== null },
		color: { color: value ?? undefined },
		delete: { onDelete: value ?? undefined },
		update: { onUpdate: value ?? undefined },
	}[key];

	return changeRef(text, schema, ref, next, () => {
		const own = relationOf(text, spanOf(ref));

		return setting(
			own.settings,
			own.settingsAt,
			[key],
			value === null ? null : `${key}: ${value}`,
		);
	});
};

const groupEdit = (
	text: string,
	schema: DbSchema,
	edit: Extract<DbmlEdit, { do: `group${string}` }>,
): TextChange[] => {
	const group = schema.groups?.find(({ name }) => name === edit.name);

	if (edit.do === 'group') {
		const ids = edit.ids.filter(
			(id) =>
				boxOf(schema, id).kind === undefined &&
				!group?.tables.includes(id),
		);
		const left = leaveGroups(text, schema, ids);

		if (edit.name === null || ids.length === 0) return left;

		const lines = ids.map((id) => pathOf(boxOf(schema, id)));

		return [
			...left,
			group
				? beforeClose(text, spanOf(group), lines.join('\n  '))
				: append(
						text,
						`TableGroup ${quoteName(wanted(edit.name))} {\n  ${lines.join('\n  ')}\n}`,
					),
		];
	}
	if (!group) throw new EditRefused('gone');

	const span = spanOf(group);
	const head = headAt(text, span[0]);

	if (edit.do === 'group.remove') return [blockRemoval(text, span)];
	if (edit.do === 'group.color')
		return setting(
			head.settings,
			head.settingsAt,
			['color'],
			edit.color === null ? null : `color: ${edit.color}`,
		);
	if (!head.name) throw new EditRefused('gone');
	if (schema.groups?.some(({ name }) => name === wanted(edit.to)))
		throw new EditRefused('taken');

	return [
		{
			from: head.name.span[0],
			insert: quoteName(wanted(edit.to)),
			to: head.name.span[1],
		},
	];
};

const noteChange = (text: string, box: DbTable, note: string): TextChange[] => {
	const [from, to] = spanOf(box);
	const written = note.trim() === '' ? null : quoteText(note);

	if (isOwnKind(box.kind)) return fieldChange(text, box, 'note', written);

	const { open } = headAt(text, from);

	if (box.kind === 'note') {
		const at = nextWritten(text, open + 1);

		return [{ from: at, insert: quoteText(note), to: pastOne(text, at) }];
	}

	// a line of the block, `Note: 'x'`; or one of its settings
	for (let at = nextWritten(text, open + 1); at < to - 1;) {
		const line = /^note\s*:\s*/iu.exec(text.slice(at));

		if (line && /[\s{]/u.test(text[at - 1] ?? ' ')) {
			const value = at + line[0].length;
			const end = pastOne(text, value);

			return [
				written === null
					? removal(text, [at, end])
					: { from: value, insert: written, to: end },
			];
		}
		at = nextWritten(
			text,
			'[{('.includes(text[at] ?? ' ')
				? pastClose(text, at)
				: pastOne(text, at),
		);
	}

	const { settings } = headAt(text, from);

	if (settings?.items.some(({ key }) => key === 'note') || written === null)
		return boxChange(text, box, 'note', written);
	if (box.kind === 'enum') return boxChange(text, box, 'note', written);

	return [beforeClose(text, [from, to], `Note: ${written}`)];
};

const changesOf = (
	text: string,
	isExtended: boolean,
	schema: DbSchema,
	edit: DbmlEdit,
): { changes: TextChange[]; id?: string } => {
	switch (edit.do) {
		case 'add': {
			const space = edit.kind === 'note' ? undefined : edit.schema;
			const parts = [
				...(space === undefined || space === '' ? [] : [space]),
				wanted(edit.name),
			];
			const id = idFor(edit.kind, parts);

			if (schema.tables.some((one) => one.id === id))
				throw new EditRefused('taken');

			return {
				id,
				changes: [
					append(
						text,
						templateOf(edit.kind, quotePath(parts), edit.text),
					),
				],
			};
		}
		case 'animate':
			return {
				changes: boxChange(
					text,
					boxOf(schema, edit.id),
					'animate',
					edit.isOn ? 'true' : null,
				),
			};
		case 'body':
			return {
				changes: fieldChange(
					text,
					boxOf(schema, edit.id),
					'body',
					edit.text.trim() === ''
						? null
						: `\`\`\`sql\n${edit.text
								.replaceAll('```', '')
								.trimEnd()
								.split(/\r?\n/u)
								.map((line) =>
									line === '' ? '' : `    ${line}`,
								)
								.join('\n')}\n  \`\`\``,
				),
			};
		case 'color':
			return {
				changes: edit.ids
					.map((id) => boxOf(schema, id))
					// DBML gives an enum no colour
					.filter(({ kind }) => kind !== 'enum')
					.flatMap((box) =>
						boxChange(
							text,
							box,
							box.kind === undefined ? 'headercolor' : 'color',
							edit.color,
						),
					),
			};
		case 'duplicate': {
			const box = boxOf(schema, edit.id);
			const [from, to] = spanOf(box);
			const { alias, name } = headAt(text, from);
			const parts = [
				...(name?.parts.slice(0, -1) ?? []),
				wanted(edit.name),
			];
			const id = idFor(box.kind ?? 'table', parts);

			if (!name) throw new EditRefused('gone');
			if (schema.tables.some((one) => one.id === id))
				throw new EditRefused('taken');

			return {
				id,
				changes: [
					append(
						text,
						text.slice(from, name.span[0]) +
							quotePath(parts) +
							text.slice(alias?.[1] ?? name.span[1], to),
					),
				],
			};
		}
		case 'group':
		case 'group.color':
		case 'group.remove':
		case 'group.rename':
			return { changes: groupEdit(text, schema, edit) };
		case 'note':
			return {
				changes: noteChange(text, boxOf(schema, edit.id), edit.text),
			};
		case 'ref.add': {
			const { from, kind, to } = edit;
			const isThere = schema.refs.some(
				(ref) =>
					!ref.isSoft &&
					[
						[ref.from, ref.to],
						[ref.to, ref.from],
					].some(
						([a, b]) =>
							a?.table === from.table &&
							a.column === from.column &&
							b?.table === to.table &&
							b.column === to.column,
					),
			);

			if (isThere) throw new EditRefused('taken');

			return {
				changes: [append(text, writtenRef(schema, { from, kind, to }))],
			};
		}
		case 'ref.kind':
		case 'ref.remove':
		case 'ref.set':
			return { changes: refEdit(text, schema, edit) };
		case 'remove':
			return { changes: removeBoxes(text, isExtended, schema, edit.ids) };
		case 'rename':
			return rename(text, isExtended, schema, edit);
		case 'tags':
			return {
				changes: boxChange(
					text,
					boxOf(schema, edit.id),
					'tags',
					edit.tags.length === 0
						? null
						: `[${edit.tags.map((tag) => quoteName(tag)).join(', ')}]`,
				),
			};
		case 'uses': {
			const box = boxOf(schema, edit.id);

			return {
				changes: fieldChange(
					text,
					box,
					box.kind === 'trigger' ? 'on' : 'uses',
					edit.names.length === 0
						? null
						: `[${edit.names.map((name) => quotePath(name.split('.'))).join(', ')}]`,
				),
			};
		}
		default:
			return { changes: columnEdit(text, schema, edit) };
	}
};

/**
 * Makes some changes in a text, whose lines keep ending as they do.
 *
 * @param text - the text
 * @param changes - what takes the place of what; what is taken twice is taken once
 *
 * @returns the text with them
 */
export const applyChanges = (text: string, changes: readonly TextChange[]) => {
	const isWindows = text.includes('\r\n');
	const sorted = changes.toSorted((a, b) => a.from - b.from || a.to - b.to);
	let written = '';
	let at = 0;

	for (const { from, insert, to } of sorted) {
		written += text.slice(at, Math.max(at, from));
		written += isWindows ? insert.replaceAll(/\r?\n/gu, '\r\n') : insert;
		at = Math.max(at, to);
	}

	return written + text.slice(at);
};

/**
 * Does something to a diagram: writes it in its text, and reads it again to be sure that
 * the text is still right.
 *
 * @param text - the text
 * @param isExtended - whether it may have what is only of `.vdbml`
 * @param edit - what is done
 *
 * @throws DbmlError when the text would not be right, with what the parser says of it;
 *   EditRefused when the name is taken, or what is changed is not there
 * @returns the text as it is left, and the box it made
 */
export const editDbml = (
	text: string,
	isExtended: boolean,
	edit: DbmlEdit,
): Edited => {
	if (!isExtended && needsVdbml(edit)) throw new DbmlError('vdbml');

	const { changes, id } = changesOf(
		text,
		isExtended,
		parseDbml(text, isExtended),
		edit,
	);
	const next = applyChanges(text, changes);

	return {
		schema: parseDbml(next, isExtended),
		text: next,
		...(id !== undefined && { id }),
		...(edit.do === 'rename' && { was: edit.id }),
	};
};
