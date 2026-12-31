/*
 * How the tables of a statement are joined with others, by the foreign keys the database
 * has.
 */
import { type DbTableColumns } from '../../../ipc/ipc.model.ts';

/** A table a statement names, and what it is called in it. */
interface Named {
	alias: string;
	table: DbTableColumns;
}

/** A way to join a table. */
export interface JoinOffer {
	/** The table that is brought. */
	label: string;
	/** What is written. */
	insert: string;
	/** The condition by itself. */
	on: string;
}

/** What comes after a table and is no name for it. */
const NO_ALIAS =
	/^(?:as|cross|full|group|having|inner|join|left|limit|natural|offset|on|order|outer|right|set|union|using|where)$/iu;

const plain = (name: string) => name.replaceAll(/["'[\]`]/gu, '');

const isSame = (one: string, other: string) =>
	one.toLowerCase() === other.toLowerCase();

/** The tables a statement names, in their order. */
const namedIn = (
	statement: string,
	tables: readonly DbTableColumns[],
): Named[] =>
	[
		...statement.matchAll(
			/\b(?:from|join)\s+(?<name>[\w"$'.[\]`]+)(?:\s+(?:as\s+)?(?<alias>[a-z_]\w*))?/giu,
		),
	].flatMap(({ groups }) => {
		const [table = '', schema] = plain(groups?.name ?? '')
			.split('.')
			.toReversed();
		const found = tables.find(
			(one) =>
				isSame(one.table, table) &&
				(schema === undefined || isSame(one.schema, schema)),
		);
		const alias = groups?.alias;

		return found
			? [
					{
						alias: alias && !NO_ALIAS.test(alias) ? alias : table,
						table: found,
					},
				]
			: [];
	});

/** A short name for a table that no other has: `order_lines` is `ol`. */
const aliasFor = (table: string, taken: readonly string[]) => {
	const base =
		table
			.replaceAll(/(?<=[a-z])(?=[A-Z])/gu, '_')
			.split(/[^\p{L}\p{N}]+/u)
			.map((part) => part[0]?.toLowerCase() ?? '')
			.join('') || 't';
	let alias = base;

	for (let at = 2; taken.some((one) => isSame(one, alias)); at += 1)
		alias = `${base}${at}`;

	return alias;
};

/** The columns of a table that point at another, and which one of it. */
const linksTo = (from: DbTableColumns, to: DbTableColumns) =>
	from.columns.flatMap(({ foreignKey, name }) => {
		if (!foreignKey) return [];

		for (const place of [`${to.schema}.${to.table}.`, `${to.table}.`])
			if (foreignKey.toLowerCase().startsWith(place.toLowerCase())) {
				const column =
					foreignKey.slice(place.length) ||
					to.columns.find(({ primaryKey }) => primaryKey)?.name;

				return column ? [{ column, name }] : [];
			}

		return [];
	});

/** How two tables go together, both ways; nothing when no key does. */
const conditionOf = (
	one: Named,
	other: Named,
	write: (name: string) => string,
) => {
	const away = linksTo(one.table, other.table).map(
		({ column, name }) =>
			`${other.alias}.${write(column)} = ${one.alias}.${write(name)}`,
	);
	const back =
		one.table === other.table
			? []
			: linksTo(other.table, one.table).map(
					({ column, name }) =>
						`${other.alias}.${write(name)} = ${one.alias}.${write(column)}`,
				);

	return [...away, ...back];
};

/**
 * What a statement can be joined with where the cursor is.
 *
 * @param before - the statement, up to the cursor
 * @param tables - what the database has
 * @param write - writes a name as the engine needs it
 *
 * @returns the ways, and how much of the end they take the place of; nothing anywhere else
 */
export const joinsAt = (
	before: string,
	tables: readonly DbTableColumns[],
	write: (name: string) => string = (name) => name,
): { offers: JoinOffer[]; typed: number } | undefined => {
	const table = /\bjoin\s+(?<word>[\w$]*)$/iu.exec(before)?.groups?.word;

	if (table !== undefined) {
		const inside = namedIn(
			before
				.slice(0, before.length - table.length)
				.replace(/\bjoin\s+$/iu, ''),
			tables,
		);
		const taken = inside.map(({ alias }) => alias);
		// the same table may be in two schemas: only one has to be told by its own
		const isTwice = (name: string) =>
			tables.filter((one) => isSame(one.table, name)).length > 1;

		return {
			offers: inside.flatMap((one) =>
				tables.flatMap((other) => {
					const alias = aliasFor(other.table, taken);
					const name = isTwice(other.table)
						? `${write(other.schema)}.${write(other.table)}`
						: write(other.table);

					return conditionOf(one, { alias, table: other }, write).map(
						(on) => ({
							insert: `${name} ${alias} ON ${on}`,
							label: other.table,
							on,
						}),
					);
				}),
			),
			typed: table.length,
		};
	}

	const condition = /\bon\s+(?<word>[\w$]*)$/iu.exec(before)?.groups?.word;

	if (condition === undefined) return undefined;

	const inside = namedIn(before, tables);
	const last = inside.at(-1);

	return last
		? {
				offers: inside.slice(0, -1).flatMap((one) =>
					conditionOf(one, last, write).map((on) => ({
						insert: on,
						label: on,
						on,
					})),
				),
				typed: condition.length,
			}
		: undefined;
};
