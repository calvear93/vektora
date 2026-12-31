import {
	type DbColumn,
	type DbSchema,
	type DbTable,
	flagsOf,
} from './dbml.model.ts';

export type ChangeKind = 'added' | 'changed' | 'removed';

/** What of a table is not the same: a column, a relation, an index or its code. */
export type ChangePart = 'code' | 'column' | 'index' | 'relation';

export interface PartChange {
	kind: ChangeKind;
	name: string;
	part: ChangePart;
	/** How it is in this diagram, and how in the other one. */
	here?: string;
	there?: string;
}

export interface BoxChange {
	id: string;
	kind: ChangeKind;
	parts: PartChange[];
	/** The box it is, or it was. */
	table: DbTable;
}

/** What a column is, as a person reads it: `varchar(20) NN = 'a'`. */
const columnSaid = (column: DbColumn) =>
	[
		column.direction,
		column.type.toLowerCase().replaceAll(/\s+/gu, ' '),
		column.isPrimary ? 'PK' : '',
		// its index is told apart
		flagsOf({ ...column, isIndexed: false }),
		column.default === undefined ? '' : `= ${column.default}`,
	]
		.filter((one) => one !== undefined && one !== '')
		.join(' ');

const codeSaid = (table: DbTable) =>
	(table.body ?? '').replaceAll(/\s+/gu, ' ').trim();

const indexesSaid = (table: DbTable) =>
	new Map(
		(table.indexes ?? []).map(({ columns, isUnique }) => [
			columns.join(', '),
			isUnique ? 'unique' : '',
		]),
	);

/** The relations of each table: whole, and from the side of the many. */
const relationsSaid = ({ refs }: DbSchema) => {
	const said = new Map<string, Map<string, string>>();

	for (const ref of refs) {
		if (ref.isSoft) continue;

		const isTurned = ref.kind === '1-n';
		const [from, to] = isTurned ? [ref.to, ref.from] : [ref.from, ref.to];
		const of = said.get(from.table) ?? new Map<string, string>();

		of.set(
			`${from.column} → ${to.table}.${to.column}`,
			[
				isTurned ? 'n-1' : ref.kind,
				ref.onDelete && `delete: ${ref.onDelete}`,
				ref.onUpdate && `update: ${ref.onUpdate}`,
			]
				.filter((one) => one !== undefined && one !== '')
				.join(', '),
		);
		said.set(from.table, of);
	}

	return said;
};

const compared = (
	part: ChangePart,
	here: ReadonlyMap<string, string>,
	there: ReadonlyMap<string, string>,
): PartChange[] => [
	...[...here].flatMap(([name, said]): PartChange[] => {
		const other = there.get(name);

		if (other === said) return [];

		return other === undefined
			? [{ here: said, kind: 'added', name, part }]
			: [{ here: said, kind: 'changed', name, part, there: other }];
	}),
	...[...there].flatMap(([name, said]): PartChange[] =>
		here.has(name) ? [] : [{ kind: 'removed', name, part, there: said }],
	),
];

const columnsOf = ({ columns }: DbTable) =>
	new Map(columns.map((column) => [column.name, columnSaid(column)]));

/**
 * Tells what a diagram has that another one does not, box by box. Where they are, their
 * colours, their tags and their notes are not of the schema: they are not looked at, nor is
 * the name of an index or of a relation.
 *
 * @param here - this diagram
 * @param there - the other one
 *
 * @returns what is not the same, by name; nothing when they are alike
 */
export const compareSchemas = (
	here: DbSchema,
	there: DbSchema,
): BoxChange[] => {
	const isSchema = ({ kind }: DbTable) =>
		(kind as string | undefined) !== 'note';
	const [own, other] = [here, there].map(
		({ tables }) =>
			new Map(tables.filter(isSchema).map((table) => [table.id, table])),
	) as [Map<string, DbTable>, Map<string, DbTable>];
	const [ownRefs, otherRefs] = [relationsSaid(here), relationsSaid(there)];
	const none = new Map<string, string>();
	const changes = [...own.values()].flatMap((table): BoxChange[] => {
		const { id } = table;
		const was = other.get(id);

		if (!was) return [{ id, kind: 'added', parts: [], table }];

		const parts = [
			...compared('column', columnsOf(table), columnsOf(was)),
			...compared('index', indexesSaid(table), indexesSaid(was)),
			...compared(
				'relation',
				ownRefs.get(id) ?? none,
				otherRefs.get(id) ?? none,
			),
			...(codeSaid(table) === codeSaid(was)
				? []
				: ([
						{ kind: 'changed', name: '', part: 'code' },
					] satisfies PartChange[])),
		];

		return parts.length === 0
			? []
			: [{ id, kind: 'changed', parts, table }];
	});

	return [
		...changes,
		...[...other.values()]
			.filter(({ id }) => !own.has(id))
			.map((table): BoxChange => ({
				id: table.id,
				kind: 'removed',
				parts: [],
				table,
			})),
	].toSorted((a, b) => a.table.name.localeCompare(b.table.name));
};
