import { type DbRef, type DbSchema } from './dbml.model.ts';
import { parseDbml, problemsOf } from './dbml.parse.ts';
import { type Span } from './dbml.scan.ts';
import { toPlainDbml } from './vdbml.model.ts';

export interface Merged {
	/** The boxes that were brought. */
	added: string[];
	/** How many were already in the diagram, and stay as they are there. */
	known: number;
	text: string;
}

const refSaid = ({ from, to }: DbRef) =>
	[from, to]
		.map(({ column, table }) => `${table}.${column}`)
		.toSorted((a, b) => a.localeCompare(b))
		.join('\n');

/** The line a place is in, whole. */
const wholeLine = (text: string, at: number): Span => {
	const end = text.indexOf('\n', at);

	return [
		text.lastIndexOf('\n', at - 1) + 1,
		end === -1 ? text.length : end + 1,
	];
};

const without = (text: string, spans: readonly Span[]) => {
	let left = text;

	for (const [from, to] of spans.toSorted(([a], [b]) => b - a))
		left = left.slice(0, from) + left.slice(to);

	return left.replaceAll(/\n{3,}/gu, '\n\n').trim();
};

/**
 * Brings to a diagram what another text draws. What the diagram already has stays as it is:
 * nothing of it is changed, only what it lacks goes after it.
 *
 * @param text - the text of the diagram
 * @param isExtended - whether it is a `.vdbml`; if not, what is only of it goes in comments
 * @param brought - what is brought, that may be a `.vdbml`, with a relation in each line
 * @param loose - its relations with tables it does not have, that may be here
 *
 * @returns the text with it, and what was brought
 */
export const mergeDbml = (
	text: string,
	isExtended: boolean,
	brought: string,
	loose: readonly string[] = [],
): Merged => {
	const now = parseDbml(text, isExtended);
	const other = parseDbml(brought, true);
	const has = new Set(now.tables.map(({ id }) => id));
	const refs = new Set(now.refs.map((ref) => refSaid(ref)));
	const repeated = other.tables.filter(({ id }) => has.has(id));
	const lines = brought.split('\n');
	const starts = lines.map((_, at) =>
		lines.slice(0, at).reduce((sum, line) => sum + line.length + 1, 0),
	);
	const spansOf = (isOut: (ref: DbRef) => boolean) => [
		...repeated.flatMap(({ span }) => (span ? [span] : [])),
		...[
			...new Set(
				other.refs
					.filter((ref) => !ref.isSoft && isOut(ref))
					.map(({ line }) => line),
			),
		].flatMap((line) =>
			line === undefined || starts[line - 1] === undefined
				? []
				: [wholeLine(brought, starts[line - 1]!)],
		),
	];
	const joined = (isOut: (ref: DbRef) => boolean) => {
		const rest = without(brought, spansOf(isOut));

		if (rest === '') return text;

		const written = isExtended ? rest : toPlainDbml(rest, 'comment');

		return `${text.trimEnd()}${text.trim() === '' ? '' : '\n\n'}${written.trim()}\n`;
	};
	const isBetweenKnown = ({ from, to }: DbRef) =>
		has.has(from.table) && has.has(to.table);
	const added = other.tables.map(({ id }) => id).filter((id) => !has.has(id));

	if (added.length === 0) return { added, known: repeated.length, text };

	let made = joined((ref) => isBetweenKnown(ref) || refs.has(refSaid(ref)));

	// the table that is here may not have the column that one points at
	if (
		problemsOf(made, isExtended).length >
		problemsOf(text, isExtended).length
	)
		made = joined(
			({ from, to }) => has.has(from.table) || has.has(to.table),
		);

	const wrong = problemsOf(made, isExtended).length;

	for (const line of loose) {
		const more = `${made.trimEnd()}\n\n${line}\n`;

		if (problemsOf(more, isExtended).length <= wrong) made = more;
	}

	return { added, known: repeated.length, text: made };
};

/** What a file that is brought or compared says, whatever it was written with. */
export const readText = async (file: Blob) => {
	const bytes = new Uint8Array(await file.arrayBuffer());
	// the tools of SQL Server save their scripts in UTF-16
	const encoding =
		bytes[0] === 0xff && bytes[1] === 0xfe
			? 'utf-16le'
			: bytes[0] === 0xfe && bytes[1] === 0xff
				? 'utf-16be'
				: 'utf-8';

	return new TextDecoder(encoding).decode(bytes);
};

/**
 * Reads a schema from a file: of SQL, or of a diagram.
 *
 * @param name - the name of the file
 * @param text - what it says
 *
 * @returns the schema, and the text of its diagram
 */
export const readSchemaFile = async (
	name: string,
	text: string,
): Promise<{ loose: string[]; schema: DbSchema; text: string }> => {
	let drawn = text;
	let loose: string[] = [];

	if (!/\.v?dbml$/iu.test(name)) {
		const { drawSql } = await import('./sql.read.ts');

		({ loose, text: drawn } = drawSql(text));
	}

	return {
		loose,
		schema: parseDbml(drawn, !/\.dbml$/iu.test(name)),
		text: drawn,
	};
};
