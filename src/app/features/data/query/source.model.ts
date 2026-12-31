import {
	type DbCell,
	type DbColumn,
	type DbColumnInfo,
	type DbEngine,
	type DbStep,
	type DbTableColumns,
} from '../../../ipc/ipc.model.ts';
import { isCut, sqlCell } from '../cells.model.ts';
import { ENGINES, quoted } from '../engines.ts';

/** The column that a value points at, and the way to its table. */
export interface LinkTarget {
	column: string;
	path: DbStep[];
	table: string;
}

/** What is known of a column of a result: only what is sure of it. */
export interface SourceColumn {
	isKey: boolean;
	/** Its name in the table. */
	name: string;
	target?: LinkTarget;
}

/** The only table the rows of a statement are of. */
export interface Source {
	columns: ReadonlyArray<SourceColumn | undefined>;
	/** Its name by itself. */
	name: string;
	/** The way to it and the columns of its key, when it is known which one it is. */
	table?: { keys: string[]; path: DbStep[] };
}

/** A piece of a statement: a word or a name in quotes, or one sign. */
interface Token {
	end: number;
	kind: 'name' | 'sign' | 'text' | 'word';
	start: number;
	/** The word in small letters, the name with no quotes, or the sign. */
	value: string;
}

const CLOSES: Readonly<Record<string, string>> = {
	'"': '"',
	"'": "'",
	'[': ']',
	'`': '`',
};
const WORD = /[\p{L}\p{N}#$%@_]/u;

/** Where something in quotes ends: a quote written twice is one of its letters. */
const endOfQuotes = (text: string, start: number, close: string) => {
	let at = start + 1;

	while (at < text.length) {
		if (text[at] !== close) at += 1;
		else if (text[at + 1] === close) at += 2;
		else return at + 1;
	}

	return text.length;
};

/** Where a comment that begins at a place ends; nothing when none does. */
const endOfComment = (text: string, start: number) => {
	const close = { '--': '\n', '/*': '*/' }[text.slice(start, start + 2)];

	if (!close) return undefined;

	const at = text.indexOf(close, start + 2);

	return at === -1 ? text.length : at + close.length;
};

/**
 * The pieces of a statement, with no spaces nor comments: a word inside quotes is not one
 * of the statement.
 *
 * @param text - the statement
 *
 * @returns its pieces
 */
const tokensOf = (text: string): Token[] => {
	const tokens: Token[] = [];
	let at = 0;

	while (at < text.length) {
		const start = at;
		const sign = text[at]!;
		const comment = endOfComment(text, at);
		const close = CLOSES[sign];

		if (comment !== undefined) {
			at = comment;
		} else if (close) {
			at = endOfQuotes(text, at, close);
			tokens.push({
				end: at,
				kind: sign === "'" ? 'text' : 'name',
				start,
				value: text
					.slice(start + 1, at - 1)
					.replaceAll(close + close, close),
			});
		} else if (WORD.test(sign)) {
			while (at < text.length && WORD.test(text[at]!)) at += 1;
			tokens.push({
				end: at,
				kind: 'word',
				start,
				value: text.slice(start, at),
			});
		} else {
			at += 1;
			if (sign.trim())
				tokens.push({ end: at, kind: 'sign', start, value: sign });
		}
	}

	return tokens;
};

const isWord = (token: Token | undefined, ...words: string[]) =>
	token?.kind === 'word' && words.includes(token.value.toLowerCase());
const isSign = (token: Token | undefined, sign: string) =>
	token?.kind === 'sign' && token.value === sign;
const isName = (token: Token | undefined) =>
	token?.kind === 'name' ||
	(token?.kind === 'word' && !/^\d/u.test(token.value));

/** What puts more than one table in a statement, or its rows together. */
const TOGETHER = [
	'except',
	'from',
	'group',
	'intersect',
	'join',
	'minus',
	'select',
	'union',
];

/** What may come after the only table of a statement. */
const AFTER = ['fetch', 'for', 'limit', 'offset', 'order', 'where'];

/** The parts of a name that is all there is, as `a.b`; nothing for anything else. */
const partsOf = (tokens: readonly Token[]) =>
	tokens.length % 2 === 1 &&
	tokens.every((token, index) =>
		index % 2 === 0 ? isName(token) : isSign(token, '.'),
	)
		? tokens.filter((_, index) => index % 2 === 0).map(({ value }) => value)
		: undefined;

/** The pieces between the commas of a list. */
const itemsOf = (tokens: readonly Token[]) => {
	const items: Token[][] = [[]];

	for (const token of tokens)
		if (isSign(token, ',')) items.push([]);
		else items.at(-1)!.push(token);

	return items;
};

/** What a statement of one table brings, and the parts of the name of that table. */
const readSelect = (statement: string) => {
	const tokens = tokensOf(statement);
	const from = tokens.findIndex((token) => isWord(token, 'from'));

	if (
		!isWord(tokens[0], 'select') ||
		tokens.filter((token) => isWord(token, ...TOGETHER)).length !== 2
	)
		return undefined;

	let first = 1;

	if (isWord(tokens[first], 'distinct')) first += 1;
	if (isWord(tokens[first], 'top')) first += 2;

	let end = from + 2;

	while (isSign(tokens[end], '.')) end += 2;

	const parts = partsOf(tokens.slice(from + 1, end));
	const isAnother = (token: Token | undefined) =>
		isName(token) && !isWord(token, ...AFTER);

	if (isWord(tokens[end], 'as')) end += 1;
	if (isAnother(tokens[end])) end += 1;

	const after = tokens[end];
	const isOver =
		after === undefined ||
		isWord(after, ...AFTER) ||
		(isSign(after, ';') && end === tokens.length - 1);

	return from > first && parts && isOver
		? { list: tokens.slice(first, from), parts }
		: undefined;
};

const isSame = (one: string, other: string) =>
	one.toLowerCase() === other.toLowerCase();

/** The only one that is so; nothing when there are more, or none. */
const only = <Item>(items: readonly Item[]) =>
	items.length === 1 ? items[0] : undefined;

/** The table of a name, when there is no doubt of which one it is. */
const tableOf = (
	parts: readonly string[],
	names: readonly DbTableColumns[],
	database: string | undefined,
) => {
	const [table, schema, catalog, ...more] = parts.toReversed();

	if (table === undefined || more.length > 0) return undefined;
	if (catalog !== undefined && !isSame(catalog, database ?? ''))
		return undefined;

	const found = names.filter(
		(one) =>
			isSame(one.table, table) &&
			(schema === undefined || isSame(one.schema, schema)),
	);

	return (
		only(found) ??
		only(
			found.filter(
				(one) =>
					one.table === table &&
					(schema === undefined || one.schema === schema),
			),
		)
	);
};

/** The way to a table from the root of its connection. */
const pathOf = (
	{ schema, table }: DbTableColumns,
	database: string | undefined,
): DbStep[] => [
	...(database ? [{ kind: 'database', name: database } as const] : []),
	...(schema && schema !== database
		? [{ kind: 'schema', name: schema } as const]
		: []),
	{ kind: 'table', name: table },
];

/** Where a column points at, when its table is known: names may have dots in them. */
const targetOf = (
	{ foreignKey }: DbColumnInfo,
	{ schema }: DbTableColumns,
	names: readonly DbTableColumns[],
	database: string | undefined,
): LinkTarget | undefined => {
	if (!foreignKey) return undefined;

	const found = only(
		names.flatMap((one) => {
			const whole = `${one.schema}.${one.table}`;
			const near = one.schema === schema ? one.table : undefined;

			return one.columns
				.filter(
					({ name, primaryKey }) =>
						foreignKey === `${whole}.${name}` ||
						(near !== undefined &&
							(foreignKey === `${near}.${name}` ||
								// SQLite may only say the table: it is its key
								(primaryKey && foreignKey === `${near}.`))),
				)
				.map(({ name }) => ({ column: name, table: one }));
		}),
	);

	if (!found) return undefined;

	const { column, table } = found;

	return { column, path: pathOf(table, database), table: table.table };
};

/**
 * The table the rows of a statement are of, and what each of its columns is there. Where
 * there is any doubt (two tables, a statement inside another, a column that is worked out
 * or has another name) nothing is said.
 *
 * @param statement - the statement
 * @param columns - the columns it gave
 * @param names - what the database has
 * @param database - the database it was run in, when one was chosen
 *
 * @returns its table; nothing when it is not only one
 */
export const sourceOf = (
	statement: string,
	columns: readonly DbColumn[],
	names: readonly DbTableColumns[],
	database?: string,
): Source | undefined => {
	const read = readSelect(statement);

	if (!read) return undefined;

	const { list, parts } = read;
	const name = parts.at(-1)!;
	const table = tableOf(parts, names, database);

	if (!table) return { columns: [], name };

	const items = itemsOf(list);
	// all of it, or all of its only table by the name it was given
	const isAll =
		items.length === 1 &&
		isSign(list.at(-1), '*') &&
		(list.length === 1 || (list.length === 3 && isSign(list[1], '.')));
	const isInOrder = items.length === columns.length;

	return {
		columns: columns.map((column, index) => {
			const chosen = isInOrder
				? partsOf(items[index]!)?.at(-1)
				: undefined;
			const own = isAll ? column.name : chosen;
			const info =
				own === undefined
					? undefined
					: only(table.columns.filter((one) => isSame(one.name, own)));

			return (
				info && {
					isKey: info.primaryKey,
					name: info.name,
					target: targetOf(info, table, names, database),
				}
			);
		}),
		name,
		table: {
			keys: table.columns
				.filter(({ primaryKey }) => primaryKey)
				.map((one) => one.name),
			path: pathOf(table, database),
		},
	};
};

/** What was found of the columns of a result: they stay the same while its rows arrive. */
const found = new WeakMap<
	readonly DbColumn[],
	{
		database: string | undefined;
		names: readonly DbTableColumns[];
		source: Source | undefined;
	}
>();

/**
 * The same as `sourceOf`, worked out once for a result and what is known of its database.
 *
 * @param statement - the statement
 * @param columns - the columns it gave
 * @param names - what the database has
 * @param database - the database it was run in, when one was chosen
 *
 * @returns its table; nothing when it is not only one
 */
export const sourceOnce = (
	statement: string,
	columns: readonly DbColumn[],
	names: readonly DbTableColumns[],
	database?: string,
): Source | undefined => {
	const known = found.get(columns);

	if (known && known.names === names && known.database === database)
		return known.source;

	const source = sourceOf(statement, columns, names, database);

	found.set(columns, { database, names, source });

	return source;
};

/**
 * The condition that leaves the rows with a value.
 *
 * @param engine - the engine it is for
 * @param column - the name of the column
 * @param kind - what the column holds
 * @param cell - the value
 *
 * @returns the condition; nothing for what cannot be compared, or came cut
 */
export const conditionFor = (
	engine: DbEngine,
	column: string,
	kind: DbColumn['kind'],
	cell: DbCell | undefined,
): string | undefined => {
	if (cell === undefined || kind === 'json' || isCut(cell)) return undefined;

	const is = cell === null ? 'IS NULL' : `= ${sqlCell(cell, kind, engine)}`;

	return `${quoted(column, ENGINES[engine].quotes)} ${is}`;
};

/**
 * A condition with one more, before the order it asks for.
 *
 * @param condition - the one there is
 * @param more - the one that is added
 *
 * @returns both
 */
export const withCondition = (condition: string, more: string) => {
	const order = tokensOf(condition).find((token, index, all) =>
		isWord(token, 'order') ? isWord(all[index + 1], 'by') : false,
	)?.start;
	const now = condition.slice(0, order).trim();
	const both = now ? `(${now}) AND ${more}` : more;

	return order === undefined ? both : `${both} ${condition.slice(order)}`;
};
