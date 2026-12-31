import { VDBML_WORDS, type VdbmlKind } from './vdbml.model.ts';

/** A column of a table of a database, as it is asked of it. */
export interface WrittenColumn {
	name: string;
	nullable: boolean;
	primaryKey: boolean;
	type: string;
	default?: string;
	/** The column it is of, as `schema.table.column`. */
	foreignKey?: string;
	increment?: boolean;
	note?: string;
	unique?: boolean;
}

export interface WrittenTable {
	columns: WrittenColumn[];
	schema: string;
	table: string;
	note?: string;
}

export interface WrittenIndex {
	columns: { text: string; isExpression?: boolean }[];
	isPrimary: boolean;
	isUnique: boolean;
	schema: string;
	table: string;
	name?: string;
}

export interface WrittenKey {
	columns: string[];
	schema: string;
	table: string;
	/** Empty when it is of the key of that table, and does not say which it is. */
	toColumns: string[];
	toSchema: string;
	toTable: string;
	onDelete?: string;
	onUpdate?: string;
}

export interface WrittenRoutine {
	kind: string;
	name: string;
	parameters: { direction: string; name: string; type: string }[];
	schema: string;
	body?: string;
	/** The table of a trigger, in its schema unless it says another. */
	on?: string;
	onSchema?: string;
	returns?: string;
}

/** What a schema has besides its columns. */
export interface WrittenRest {
	enums: { name: string; schema: string; values: string[] }[];
	indexes: WrittenIndex[];
	keys: WrittenKey[];
	routines: WrittenRoutine[];
	/** What is only a name with fields: a sequence, or a type with what it is made of. */
	others?: {
		fields: Record<string, string>;
		kind: 'sequence' | 'type';
		name: string;
		schema: string;
	}[];
}

// a name is written bare while it is only letters, figures and `_`
const named = (name: string) => {
	if (/^[A-Z_a-z]\w*$/u.test(name)) return name;

	const escaped = name.replaceAll('"', String.raw`\"`);

	return `"${escaped}"`;
};

// the schema everything is in when none is said
const PLAIN = new Set(['', 'dbo', 'main', 'public']);

const tableName = (schema: string, table: string) =>
	PLAIN.has(schema) ? named(table) : `${named(schema)}.${named(table)}`;

// a type with spaces or signs is written between quotes: `timestamp with time zone`
const typed = (type: string) =>
	/^[\w.]+(?:\([\s\d,]*\))?$/u.test(type) ? type : `"${type}"`;

// a default of the database is an expression unless it is a number or a text
const defaultOf = (written: string) => {
	if (/^-?\d+(?:\.\d+)?$/u.test(written)) return written;

	const text = /^'(?<text>(?:[^']|'')*)'(?:::[\s\w]+)?$/u.exec(written)
		?.groups?.text;

	if (text === undefined) {
		const bare = written.replaceAll('`', '');

		return `\`${bare}\``;
	}

	const escaped = text.replaceAll("''", String.raw`\'`);

	return `'${escaped}'`;
};

const noted = (note: string) => {
	const escaped = note
		.replaceAll('\\', '\\\\')
		.replaceAll("'", String.raw`\'`)
		.split('\n')
		.map((line) => line.trim())
		.join(' ');

	return `note: '${escaped}'`;
};

// `[pk, note: 'a']`, or nothing when there is nothing to say
const settled = (settings: readonly string[]) => {
	const said = settings.filter((one) => one !== '').join(', ');

	return said === '' ? '' : ` [${said}]`;
};

const columnOf = (
	{
		default: preset,
		increment,
		name,
		note,
		nullable,
		primaryKey,
		type,
		unique,
	}: WrittenColumn,
	isKeyApart: boolean,
) => {
	const settings = [
		primaryKey && !isKeyApart ? 'pk' : '',
		increment ? 'increment' : '',
		nullable || primaryKey ? '' : 'not null',
		unique && !primaryKey ? 'unique' : '',
		preset === undefined || preset === ''
			? ''
			: `default: ${defaultOf(preset)}`,
		note === undefined || note === '' ? '' : noted(note),
	];

	return `  ${named(name)} ${typed(type === '' ? 'any' : type)}${settled(settings)}`;
};

const listed = (names: readonly string[]) =>
	names.length === 1
		? named(names[0] ?? '')
		: `(${names.map((name) => named(name)).join(', ')})`;

// the key when it is of several columns, and then what the table is found by
const indexesOf = (
	{ columns }: WrittenTable,
	keys: readonly string[],
	indexes: readonly WrittenIndex[],
) => {
	const known = new Set(columns.map(({ name }) => name));

	return [
		...(keys.length > 1 ? [`    ${listed(keys)} [pk]`] : []),
		...indexes.flatMap(({ columns: parts, isPrimary, isUnique, name }) => {
			if (
				isPrimary ||
				parts.length === 0 ||
				parts.some(
					({ isExpression, text }) =>
						text.includes('`') ||
						(!isExpression && !known.has(text)),
				)
			)
				return [];

			const isOne = parts.length === 1 && !parts[0]?.isExpression;
			const list = parts
				.map(({ isExpression, text }) =>
					isExpression ? `\`${text}\`` : named(text),
				)
				.join(', ');
			const settings = [
				isUnique ? 'unique' : '',
				name ? noted(name).replace('note', 'name') : '',
			];

			return [
				['    ', isOne ? list : `(${list})`, settled(settings)].join(
					'',
				),
			];
		}),
	];
};

const sameTable = (schema: string, table: string) => {
	const wanted = tableName(schema, table);

	return (one: { schema: string; table: string }) =>
		tableName(one.schema, one.table) === wanted;
};

// in the order the key has: a database finds with it from its first column on
const keyOf = (table: WrittenTable, indexes: readonly WrittenIndex[]) => {
	const columns = table.columns
		.filter(({ primaryKey }) => primaryKey)
		.map(({ name }) => name);
	const said = indexes
		.find(({ isPrimary }) => isPrimary)
		?.columns.map(({ text }) => text);

	return said?.length === columns.length &&
		said.every((name) => columns.includes(name))
		? said
		: columns;
};

/** What a trigger waits for, as its statement says it: `after insert, update`. */
export const eventsOf = (statement: string) => {
	const found =
		/\b(?<when>after|before|for|instead\s+of)\s+(?<what>(?:delete|insert|truncate|update)\b[\s\S]*)/iu.exec(
			statement,
		)?.groups;

	if (!found?.when || !found.what) return;

	const what: string[] = [];

	for (const word of found.what.toLowerCase().split(/[\s,]+/u)) {
		if (/^(?:delete|insert|truncate|update)$/u.test(word)) what.push(word);
		// `or`, and the columns of an `update of a, b`, go on; what comes next does not
		else if (word === 'on' || word === 'as' || word === 'for') break;
	}

	const when = found.when.toLowerCase().replaceAll(/\s+/gu, ' ');

	return `${when === 'for' ? 'after' : when} ${[...new Set(what)].join(', ')}`;
};

// what a view asks for, without the words that make it
const queryOf = (body: string) =>
	body
		.replace(/^\s*create\s[\s\S]+?\sas\s+/iu, '')
		// IRIS tells its columns before, and how it was made after
		.replace(/^\s*\([^)]*\)\s*(?=select\b)/iu, '')
		.replace(/\/\*#OPTIONS[\s\S]*?\*\/\s*$/u, '')
		.trim();

const inLine = (text: string) => text.replaceAll(/\s+/gu, ' ').trim();

const bodyOf = (body: string) =>
	body.includes('```')
		? []
		: [
				'  body: ```sql',
				...body
					.replaceAll('\r\n', '\n')
					.split('\n')
					.map((line) => (line.trim() === '' ? '' : `    ${line}`)),
				'  ```',
			];

const routineOf = (
	name: string,
	routine: WrittenRoutine,
	view: WrittenTable | undefined,
) => {
	const { body, on, onSchema, parameters, returns, schema } = routine;
	const kind = routine.kind as VdbmlKind;
	const code = kind === 'view' ? queryOf(body ?? '') : (body ?? '').trim();
	const events = kind === 'trigger' ? eventsOf(code) : undefined;

	return [
		`${VDBML_WORDS[kind]} ${tableName(schema, name)} {`,
		...(view?.columns ?? []).map((column) =>
			`  ${named(column.name)} ${inLine(column.type)}`.trimEnd(),
		),
		...(events === undefined ? [] : [`  ${events}`]),
		...parameters.map((one) =>
			`  ${one.direction} ${named(one.name)} ${inLine(one.type)}`.trimEnd(),
		),
		...(kind === 'function' && returns
			? [`  returns ${inLine(returns)}`]
			: []),
		...(on === undefined
			? []
			: [`  on: [${tableName(onSchema ?? schema, on)}]`]),
		...(code === '' ? [] : bodyOf(code)),
		'}',
	].join('\n');
};

/** What a diagram is written as, and whether it needs what only `.vdbml` has. */
export interface Drawn {
	extension: 'dbml' | 'vdbml';
	/** The relations with a table that was not read: right only where that one is. */
	loose: string[];
	text: string;
}

const NOTHING: WrittenRest = { enums: [], indexes: [], keys: [], routines: [] };

/**
 * Writes the tables of a database as the text of a diagram: each with its columns, its key
 * and its indexes, then what points from one to another, and then its views, its routines
 * and its triggers with their code. Two with the same name and other parameters are told
 * apart with a number.
 *
 * @param tables - the tables, with their columns; the views too
 * @param rest - what else is known of them
 *
 * @returns the text, and the extension it goes with
 */
export const drawDatabase = (
	tables: readonly WrittenTable[],
	rest: WrittenRest = NOTHING,
): Drawn => {
	const routines = rest.routines.filter(({ kind }) =>
		Object.hasOwn(VDBML_WORDS, kind),
	);
	const views = new Set(
		routines
			.filter(({ kind }) => kind === 'view')
			.map(({ name, schema }) => tableName(schema, name)),
	);
	const plain = tables.filter(
		({ schema, table }) => !views.has(tableName(schema, table)),
	);
	const known = new Map(
		plain.map((table) => [tableName(table.schema, table.table), table]),
	);
	const blocks = plain.map((table) => {
		const indexes = rest.indexes.filter(
			sameTable(table.schema, table.table),
		);
		const keys = keyOf(table, indexes);
		const lines = indexesOf(table, keys, indexes);

		return [
			`Table ${tableName(table.schema, table.table)} {`,
			...table.columns.map((column) => columnOf(column, keys.length > 1)),
			...(lines.length > 0 ? ['', '  indexes {', ...lines, '  }'] : []),
			...(table.note ? ['', `  ${noted(table.note)}`] : []),
			'}',
		].join('\n');
	});
	const whole = rest.keys.flatMap((key) => {
		const from = tableName(key.schema, key.table);
		const to = tableName(key.toSchema, key.toTable);
		const target = known.get(to);

		if (!known.has(from) || (!target && key.toColumns.length === 0))
			return [];

		const ends =
			key.toColumns.length > 0 || !target
				? key.toColumns
				: keyOf(
						target,
						rest.indexes.filter(
							sameTable(key.toSchema, key.toTable),
						),
					);

		if (ends.length !== key.columns.length || ends.length === 0) return [];

		const settings = [
			key.onDelete ? `delete: ${key.onDelete}` : '',
			key.onUpdate ? `update: ${key.onUpdate}` : '',
		];

		return [
			{
				isLoose: !target,
				to,
				columns: key.columns.map((column) => `${from}.${column}`),
				line: `Ref: ${from}.${listed(key.columns)} > ${to}.${listed(ends)}${settled(settings)}`,
			},
		];
	});
	// what a whole key says is not said again column by column
	const said = [
		...new Map(
			whole.map((one) => [one.columns.join('\n') + one.to, one]),
		).values(),
	];
	const told = new Set(whole.flatMap(({ columns }) => columns));
	const refs = plain.flatMap(({ columns, schema, table }) =>
		columns.flatMap(({ foreignKey, name }) => {
			const parts = foreignKey?.split('.') ?? [];
			const column = parts.pop();
			const target = parts.pop();
			const from = tableName(schema, table);

			if (
				column === undefined ||
				column === '' ||
				target === undefined ||
				told.has(`${from}.${name}`)
			)
				return [];

			const pointed = tableName(parts.join('.') || schema, target);

			// a table that was not read cannot be pointed at: the text would not be read
			return known.has(pointed)
				? [`Ref: ${from}.${named(name)} > ${pointed}.${named(column)}`]
				: [];
		}),
	);
	const taken = new Set<string>();
	const own = routines.map((routine) => {
		const key = (name: string) =>
			`${routine.kind}:${tableName(routine.schema, name)}`;
		let { name } = routine;

		for (let count = 2; taken.has(key(name)); count++)
			name = `${routine.name}_${count}`;
		taken.add(key(name));

		return routineOf(
			name,
			routine,
			routine.kind === 'view'
				? tables.find(sameTable(routine.schema, routine.name))
				: undefined,
		);
	});
	const block = (title: string, lines: readonly string[]) =>
		[`${title} {`, ...lines.map((line) => `  ${line}`), '}'].join('\n');
	const others = (rest.others ?? []).map(({ fields, kind, name, schema }) =>
		block(
			`${VDBML_WORDS[kind]} ${tableName(schema, name)}`,
			Object.entries(fields).map(([key, value]) => `${key}: ${value}`),
		),
	);
	const enums = rest.enums.map(({ name, schema, values }) =>
		block(
			`Enum ${tableName(schema, name)}`,
			values.map((value) => named(value)),
		),
	);
	const lines = [
		...said.flatMap(({ isLoose, line }) => (isLoose ? [] : [line])),
		...refs,
	];
	const text = [
		...enums,
		...others,
		...blocks,
		...(lines.length > 0 ? [lines.join('\n')] : []),
		...own,
	].join('\n\n');

	return {
		loose: said.flatMap(({ isLoose, line }) => (isLoose ? [line] : [])),
		extension: own.length > 0 || others.length > 0 ? 'vdbml' : 'dbml',
		text: text === '' ? '' : `${text}\n`,
	};
};

/**
 * The same, when only the columns are known: it is always a DBML any program reads.
 *
 * @param tables - the tables, with their columns
 *
 * @returns the DBML text
 */
export const toDbml = (tables: readonly WrittenTable[]) =>
	drawDatabase(tables).text;
