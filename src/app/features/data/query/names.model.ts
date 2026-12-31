import { type DbTableColumns } from '../../../ipc/ipc.model.ts';

/** What may be written after a name and a dot, or in the place of a command. */
const MONGO_METHODS = [
	'aggregate([])',
	'countDocuments({})',
	'distinct("")',
	'find({})',
	'findOne({})',
	'getIndexes()',
];

/** The commands of Redis that only read, which are the ones to begin with. */
const REDIS_COMMANDS = [
	'DBSIZE',
	'EXISTS',
	'GET',
	'HGET',
	'HGETALL',
	'HLEN',
	'INFO',
	'LLEN',
	'LRANGE',
	'MGET',
	'SCAN',
	'SCARD',
	'SELECT',
	'SMEMBERS',
	'SSCAN',
	'STRLEN',
	'TTL',
	'TYPE',
	'XLEN',
	'XRANGE',
	'ZCARD',
	'ZRANGE',
];

/** A name of a database, as the list of an editor takes it. */
export interface NameOffer {
	kind: 'column' | 'foreign' | 'key' | 'schema' | 'table';
	label: string;
	about?: string;
	apply?: string;
	boost?: number;
	origin?: string;
	sign?: string;
}

/** What is said of a column. */
export interface NameTexts {
	foreignKey: (column: string) => string;
	nullable: string;
	primaryKey: string;
	required: string;
}

interface Level {
	[name: string]: Branch;
}
interface Branch {
	children: Level | NameOffer[];
	self: NameOffer;
}

/**
 * The names of a database as the grammar of SQL completes with them: its tables with
 * their columns, by schema and by themselves.
 *
 * @param tables - what the database has
 * @param texts - what is said of a column
 * @param write - writes a name as the engine needs it
 *
 * @returns the names
 */
export const sqlNames = (
	tables: readonly DbTableColumns[],
	texts?: NameTexts,
	write: (name: string) => string = (name) => name,
): Level => {
	const names: Level = {};
	const given = (label: string) => {
		const apply = write(label);

		return apply === label ? { label } : { apply, label };
	};

	for (const { columns, schema, table } of tables) {
		const own = columns.map(
			({ foreignKey, name, nullable, primaryKey, type }): NameOffer => ({
				...given(name),
				about: primaryKey
					? texts?.primaryKey
					: foreignKey
						? texts?.foreignKey(foreignKey)
						: nullable
							? texts?.nullable
							: texts?.required,
				// the ones a statement needs most go first
				boost: primaryKey ? 3 : foreignKey ? 2 : 1,
				kind: primaryKey ? 'key' : foreignKey ? 'foreign' : 'column',
				origin: foreignKey
					? `→ ${foreignKey.split('.').slice(-2).join('.')}`
					: table,
				sign: type,
			}),
		);
		const branch: Branch = {
			children: own,
			self: { ...given(table), kind: 'table', origin: schema || undefined },
		};

		if (schema) {
			const inside = names[schema]?.children;

			names[schema] = {
				children: {
					...(Array.isArray(inside) ? {} : inside),
					[table]: branch,
				},
				self: { ...given(schema), kind: 'schema' },
			};
		}
		// a schema and a table may have the same name: the schema is the one that stays
		if (!(table in names)) names[table] = branch;
	}

	return names;
};

/**
 * What can go where the cursor is, for what is not SQL.
 *
 * @param engine - `mongodb` or `redis`
 * @param before - the line until the cursor
 * @param tables - what the database has
 *
 * @returns the options and how much of the line they take the place of; nothing when
 * there is nothing to offer there
 */
export const wordsFor = (
	engine: 'mongodb' | 'redis',
	before: string,
	tables: readonly DbTableColumns[],
): { options: string[]; typed: number } | undefined => {
	if (engine === 'redis') {
		const word = /^\s*(?<word>[a-z]*)$/iu.exec(before)?.groups?.word;

		return word === undefined
			? undefined
			: { options: REDIS_COMMANDS, typed: word.length };
	}

	const method = /\bdb\.[\w$]+\.(?<word>\w*)$/u.exec(before)?.groups?.word;

	if (method !== undefined)
		return { options: MONGO_METHODS, typed: method.length };

	const collection = /\bdb\.(?<word>\w*)$/u.exec(before)?.groups?.word;

	if (collection !== undefined)
		return {
			options: tables
				.map(({ table }) => table)
				// one with other letters needs its name in quotes
				.filter((name) => /^[\w$]+$/u.test(name)),
			typed: collection.length,
		};

	const field = /[,{]\s*(?<word>[\w$]+)$/u.exec(before)?.groups?.word;

	if (field === undefined) return undefined;

	return {
		options: [
			...new Set(
				tables
					.filter(({ table }) => before.includes(table))
					.flatMap(({ columns }) => columns.map(({ name }) => name)),
			),
		],
		typed: field.length,
	};
};
