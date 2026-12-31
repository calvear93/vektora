import { type DbEngine, type DbStep } from '../../ipc/ipc.model.ts';
import { ENGINES, nameIn, quoted, tableName } from './engines.ts';

/** What shows a key of Redis, by the type of what it holds. */
const REDIS_READS: Readonly<Record<string, (key: string) => string>> = {
	hash: (key) => `HGETALL ${key}`,
	list: (key) => `LRANGE ${key} 0 199`,
	set: (key) => `SSCAN ${key} 0 COUNT 200`,
	stream: (key) => `XRANGE ${key} - + COUNT 200`,
	string: (key) => `GET ${key}`,
	zset: (key) => `ZRANGE ${key} 0 199 WITHSCORES`,
};

/** How many rows a table is looked at with, when nothing else is said. */
export const FIRST_ROWS = 200;

/** How many rows a page may have. */
export const PAGE_ROWS = [100, 200, 500, 1000] as const;

/** A column a table is read in the order of. */
export interface LookOrder {
	column: string;
	isDescending: boolean;
}

/** A table that is looked at. */
export interface Look {
	/** What its rows have to be; empty for all. */
	condition: string;
	/** Its whole name, in quotes. */
	table: string;
	/** How many rows come before the ones on show. */
	offset?: number;
	/** What its rows are in the order of; as the server gives them when there is none. */
	order?: readonly LookOrder[];
	/** How many rows are brought. */
	rows?: number;
}

/**
 * Whether a table can be read a page at a time. ODBC and JDBC are bridges to any engine: no
 * words for it are the ones of all.
 *
 * @param engine - the engine
 *
 * @returns whether there is a next page
 */
export const hasPages = (engine: DbEngine) =>
	ENGINES[engine].isSql && engine !== 'odbc' && engine !== 'jdbc';

const orderText = (engine: DbEngine, order: readonly LookOrder[]) =>
	order
		.map(
			({ column, isDescending }) =>
				quoted(column, ENGINES[engine].quotes) +
				(isDescending ? ' DESC' : ''),
		)
		.join(', ');

/**
 * The statement that shows a page of a table. What the person writes has lines of its own:
 * a comment in it takes nothing else with it.
 *
 * @param engine - the engine
 * @param look - the table, its condition, its order and its page
 *
 * @returns the statement
 */
export const writeLook = (
	engine: DbEngine,
	{ condition, offset = 0, order = [], rows = FIRST_ROWS, table }: Look,
) => {
	const where = condition.trim() ? `\nWHERE ${condition.trim()}` : '';
	const by = order.length > 0 ? `\nORDER BY ${orderText(engine, order)}` : '';

	switch (engine) {
		case 'jdbc':
		case 'odbc':
			return `SELECT * FROM ${table}${where}${by};`;
		case 'iris':
			// it has no OFFSET: the rows of an inner query are counted
			return offset > 0
				? `SELECT * FROM (SELECT TOP ALL * FROM ${table}${where}${by}\n) WHERE %VID BETWEEN ${offset + 1} AND ${offset + rows};`
				: `SELECT TOP ${rows} * FROM ${table}${where}${by};`;
		case 'sqlserver':
			// it only skips rows that are in some order
			return offset > 0
				? `SELECT * FROM ${table}${where}${by || '\nORDER BY (SELECT NULL)'}\nOFFSET ${offset} ROWS FETCH NEXT ${rows} ROWS ONLY;`
				: `SELECT TOP ${rows} * FROM ${table}${where}${by};`;
		default: {
			const skip = offset > 0 ? ` OFFSET ${offset}` : '';

			return `SELECT * FROM ${table}${where}${by}${where || by ? '\n' : ' '}LIMIT ${rows}${skip};`;
		}
	}
};

/**
 * The way to a table by its whole name, as `tableName` writes it.
 *
 * @param engine - the engine
 * @param table - its name, each part in quotes
 * @param database - the database it is looked at in, when the name does not say it
 *
 * @returns the way; nothing for a name that is not all in quotes: each engine reads it its
 *   own way
 */
export const pathOfTable = (
	engine: DbEngine,
	table: string,
	database?: string,
): DbStep[] | undefined => {
	const [open, close] = ENGINES[engine].quotes;
	const names: string[] = [];
	let at = 0;

	while (at < table.length) {
		if (table[at] !== open) return undefined;

		let name = '';

		for (at += 1; ; at += 1) {
			const letter = table[at];

			if (letter === undefined) return undefined;
			if (letter !== close) name += letter;
			else if (table[at + 1] === close) {
				name += close;
				at += 1;
			} else break;
		}
		names.push(name);
		at += 1;
		if (at < table.length && table[at] !== '.') return undefined;
		at += 1;
	}

	const own = names.pop();
	// two names are a schema and its table, but where there are no schemas
	const schema = engine === 'mysql' ? undefined : names.pop();
	const holder = names.pop() ?? database;

	if (!own || names.length > 0) return undefined;

	return [
		...(holder ? [{ kind: 'database', name: holder } as const] : []),
		...(schema ? [{ kind: 'schema', name: schema } as const] : []),
		{ kind: 'table', name: own },
	];
};

/**
 * The statement of all the rows a table that is looked at has, and not only of its page.
 *
 * @param engine - the engine
 * @param look - the table, its condition and its order
 *
 * @returns the statement
 */
export const writeWhole = (
	engine: DbEngine,
	{ condition, order = [], table }: Look,
) =>
	[
		`SELECT * FROM ${table}`,
		...(condition.trim() ? [`WHERE ${condition.trim()}`] : []),
		...(order.length > 0 ? [`ORDER BY ${orderText(engine, order)}`] : []),
	].join('\n');

/**
 * What shows the beginning of a table, a collection or a key.
 *
 * @param engine - the engine
 * @param path - the way to it
 * @param detail - what is said of it beside its name: the type of a key
 * @param condition - what its rows have to be, for a table or a view
 * @param rows - how many are brought
 *
 * @returns the statement; nothing for what holds no rows
 */
export const lookAt = (
	engine: DbEngine,
	path: readonly DbStep[],
	detail = '',
	condition = '',
	rows = FIRST_ROWS,
): string | undefined => {
	const last = path.at(-1);

	if (!last) return undefined;
	if (last.kind === 'collection')
		return `db.getCollection(${JSON.stringify(last.name)}).find({}).limit(${rows})`;
	if (last.kind === 'key') {
		const key = JSON.stringify(last.name);
		const read =
			REDIS_READS[detail.split(' ')[0] ?? '']?.(key) ?? `TYPE ${key}`;
		const database = nameIn(path, 'database');

		return database ? `SELECT ${database}\n${read}` : read;
	}
	if (last.kind !== 'table' && last.kind !== 'view') return undefined;

	return writeLook(engine, {
		condition,
		rows,
		table: tableName(engine, path),
	});
};

/** The order that is written: names in the quotes of the engine, each with its way. */
const readOrder = (engine: DbEngine, text: string): LookOrder[] => {
	const [open, close] = ENGINES[engine].quotes;
	const order: LookOrder[] = [];
	let at = 0;

	while (text[at] === open) {
		let column = '';

		for (at += 1; at < text.length; at += 1) {
			if (text[at] !== close) column += text[at]!;
			else if (text[at + 1] === close) {
				column += close;
				at += 1;
			} else break;
		}
		at += 1;

		const isDescending = text.startsWith(' DESC', at);

		order.push({ column, isDescending });
		if (isDescending) at += ' DESC'.length;
		if (!text.startsWith(', ', at)) break;
		at += 2;
	}

	return order;
};

const ORDER_BY = '\nORDER BY ';

/** Whether a text is the name of a table and nothing else: no order, no other statement. */
const isName = (engine: DbEngine, text: string) => {
	const [open, close] = ENGINES[engine].quotes.map(
		(quote) => String.raw`\x${quote.codePointAt(0)!.toString(16)}`,
	);
	const part = String.raw`(?:${open}(?:[^${close}]|${close}{2})+${close}|[\p{L}\p{N}_#$%@]+)`;

	return new RegExp(String.raw`^${part}(?:\.${part})*$`, 'u').test(text);
};

/** What each way of asking for a page ends with, once the table and its rows are said. */
const ENDS =
	/(?:\nOFFSET (?<skipped>\d+) ROWS FETCH NEXT (?<next>\d+) ROWS ONLY|\n\) WHERE %VID BETWEEN (?<from>\d+) AND (?<to>\d+)|[\n ]LIMIT (?<limit>\d+)(?: OFFSET (?<offset>\d+))?)?;$/u;

/**
 * Reads back a statement that shows a page of a table: the one that was written to look at
 * it, and not one the person made their own.
 *
 * @param engine - the engine
 * @param text - what is written in an editor
 *
 * @returns its table, its condition, its order and its page; nothing for any other text
 */
export const readLook = (engine: DbEngine, text: string): Look | undefined => {
	if (!ENGINES[engine].isSql) return undefined;

	const whole = text.trim();
	const begin =
		/^SELECT (?:TOP (?<top>\d+) )?\* FROM (?:\(SELECT TOP ALL \* FROM )?/u.exec(
			whole,
		);
	const end = ENDS.exec(whole);

	if (!begin || !end) return undefined;

	const { from, limit, next, offset, skipped, to } = end.groups ?? {};
	const before = from === undefined ? 0 : Number(from) - 1;
	const rows =
		to === undefined
			? (limit ?? next ?? begin.groups?.top)
			: Number(to) - before;
	const middle = whole.slice(begin[0].length, end.index);
	const by = middle.lastIndexOf(ORDER_BY);

	// what the person wrote may say it too, in a text of theirs: then there is no order
	for (const [asked, order] of [
		...(by === -1
			? []
			: [
					[
						middle.slice(0, by),
						readOrder(engine, middle.slice(by + ORDER_BY.length)),
					] as const,
				]),
		[middle, []] as const,
	]) {
		const where = asked.indexOf('\nWHERE ');
		const look: Look = {
			condition: where === -1 ? '' : asked.slice(where + 7).trim(),
			offset: before || Number(offset ?? skipped ?? 0),
			order,
			rows: rows === undefined ? FIRST_ROWS : Number(rows),
			table: (where === -1 ? asked : asked.slice(0, where)).trim(),
		};

		// written again it is the same text, or it is not one of these
		if (isName(engine, look.table) && writeLook(engine, look) === whole)
			return look;
	}

	return undefined;
};
