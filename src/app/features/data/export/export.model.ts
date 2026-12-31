import {
	type DbColumn,
	type DbColumnInfo,
	type DbConnection,
	type DbStep,
	type ExportColumn,
	type ExportConfig,
	type ExportFormat,
	type ExportJob,
	type ExportPlan,
	type ExportPreset,
	type ExportSpec,
	type ExportStrategy,
	type ExportWriting,
} from '../../../ipc/ipc.model.ts';

/** What the person asked to take to a file. */
export interface ExportAsk {
	/** The columns of what a query gave; the ones of a table are asked for. */
	columns?: readonly DbColumn[];
	connection: DbConnection;
	database?: string;
	/** About how many rows it has. */
	estimate?: number;
	/** How it is called: the name its file begins with. */
	name: string;
	source: ExportSpec['source'];
}

/** A column in the form: one that is off is not in the file. */
export interface ColumnDraft extends ExportColumn {
	id: string;
	isOn: boolean;
	/** The type its column has. */
	type: string;
}

/** What is chosen in the form: the strategy may be left to the app. */
export type StrategyChoice = 'auto' | ExportStrategy;

export const FORMATS = ['csv', 'tsv', 'json', 'jsonLines'] as const;

const ENDINGS: Record<ExportFormat, string> = {
	csv: 'csv',
	json: 'json',
	jsonLines: 'jsonl',
	tsv: 'tsv',
};

/** Whether a format has objects, and not lines of values. */
export const isJson = (format: ExportFormat) =>
	format === 'json' || format === 'jsonLines';

/** How a file is written when nothing else is said. */
export const plainWriting = (format: ExportFormat): ExportWriting => ({
	format,
	hasHeader: true,
	hasMark: false,
	isPacked: false,
	nullText: '',
	partRows: 0,
	quotesAll: false,
	separator: ',',
	skipsNull: false,
});

const KNOWN_ENDING = /\.(?:csv|jsonl?|tsv)(?:\.gz)?$/iu;

/**
 * A file with the ending of what is written in it. An ending the person wrote, that is not
 * one of these, stays.
 *
 * @param file - the file
 * @param writing - how it is written
 *
 * @returns the file with its ending
 */
export const withEnding = (
	file: string,
	{ format, isPacked }: Pick<ExportWriting, 'format' | 'isPacked'>,
) => {
	const known = KNOWN_ENDING.exec(file);
	const own = `.${ENDINGS[format]}${isPacked ? '.gz' : ''}`;

	if (known) return file.slice(0, known.index) + own;

	return /[^/\\]\.\w{1,8}$/u.test(file) ? file : file + own;
};

/**
 * Where a table is left at first: its name, with nothing a file cannot have.
 *
 * @param folder - the folder of the exports
 * @param name - what the table is called
 * @param writing - how it is written
 *
 * @returns the file
 */
export const fileFor = (
	folder: string,
	name: string,
	writing: Pick<ExportWriting, 'format' | 'isPacked'>,
) => {
	const separator =
		folder.includes('\\') || !folder.includes('/') ? '\\' : '/';
	const safe = [...name]
		.map((letter) =>
			letter < ' ' || '<>:"/\\|?*'.includes(letter) ? '_' : letter,
		)
		.join('')
		.trim();
	const { format, isPacked } = writing;

	return `${/[/\\]$/u.test(folder) ? folder : folder + separator}${safe || 'export'}.${ENDINGS[format]}${isPacked ? '.gz' : ''}`;
};

/** The columns of a table, or of what a query gave, all of them in the file. */
export const draftColumns = (
	columns: ReadonlyArray<Pick<DbColumnInfo, 'name' | 'type'>>,
): ColumnDraft[] =>
	columns.map(({ name, type }, place) => ({
		id: `${place}:${name}`,
		fixed: '',
		format: 'auto',
		from: name,
		isOn: true,
		name,
		type,
	}));

/**
 * The columns of a table as a mapping that was kept says: the ones it does not know are
 * left out, at the end, and the ones the table does not have are not there.
 *
 * @param columns - the columns of the table
 * @param preset - the mapping
 *
 * @returns the columns of the form
 */
export const applyPreset = (
	columns: readonly ColumnDraft[],
	preset: Pick<ExportPreset, 'columns'>,
): ColumnDraft[] => {
	const own = columns.filter(({ from }) => from !== null);
	const used = new Set<string>();
	const kept = preset.columns.flatMap((column, place): ColumnDraft[] => {
		if (column.from === null)
			return [{ ...column, id: `fixed:${place}`, isOn: true, type: '' }];

		const mine = own.find(({ from }) => from === column.from);

		if (!mine) return [];

		used.add(mine.id);

		return [{ ...mine, ...column, isOn: true }];
	});

	return [
		...kept,
		...own
			.filter(({ id }) => !used.has(id))
			.map((column) => ({ ...column, isOn: false })),
	];
};

const asColumns = (columns: readonly ColumnDraft[]): ExportColumn[] =>
	columns
		.filter(({ isOn }) => isOn)
		.map(({ fixed, format, from, name }) => ({
			fixed,
			format,
			from,
			name: name.trim() || (from ?? ''),
		}));

/** Whether the columns go as they come: all, in their order and with their names. */
const isAsItComes = (columns: readonly ColumnDraft[], all: number) =>
	columns.length === all &&
	columns.every(
		({ format, from, id, isOn, name }, place) =>
			isOn &&
			from !== null &&
			name === from &&
			format === 'auto' &&
			id.startsWith(`${place}:`),
	);

/** What is wrong with the names of the columns in the file. */
export type NamesProblem = 'none' | 'twice';

/**
 * What is wrong with the columns of the file: none is chosen, or two take the same place.
 *
 * @param columns - the columns of the form
 * @param format - the format of the file: in JSON, `a` and `a.b` cannot both be
 *
 * @returns what is wrong; nothing when they are fine
 */
export const namesProblem = (
	columns: readonly ColumnDraft[],
	format: ExportFormat,
): NamesProblem | undefined => {
	const names = asColumns(columns).map(({ name }) => name);

	if (names.length === 0) return 'none';
	if (new Set(names).size < names.length) return 'twice';
	if (
		isJson(format) &&
		names.some((name) =>
			names.some((other) => other.startsWith(`${name}.`)),
		)
	)
		return 'twice';

	return undefined;
};

/** What the form holds. */
export interface ExportDraft {
	columns: readonly ColumnDraft[];
	file: string;
	keys: readonly string[];
	mostRows: number;
	pageRows: number;
	pageSeconds: number;
	readers: number;
	restMs: number;
	retries: number;
	strategy: StrategyChoice;
	writing: ExportWriting;
}

/**
 * How the form begins.
 *
 * @param config - what the settings say
 * @param plan - what the table can be read by
 * @param ask - what is taken
 * @param folder - where the files are left
 *
 * @returns the form
 */
export const newDraft = (
	config: ExportConfig,
	plan: Pick<ExportPlan, 'columns' | 'keys'>,
	ask: Pick<ExportAsk, 'name'>,
	folder: string,
): ExportDraft => {
	const writing = plainWriting(config.format);

	return {
		columns: draftColumns(plan.columns),
		file: fileFor(folder, ask.name, writing),
		keys: plan.keys,
		mostRows: 0,
		pageRows: config.pageRows,
		pageSeconds: config.pageSeconds,
		readers: 4,
		restMs: 0,
		retries: config.retries,
		// by a key it has not is no way to read it
		strategy:
			config.strategy === 'stream' ||
			(config.strategy === 'key' && plan.keys.length > 0)
				? config.strategy
				: 'auto',
		writing,
	};
};

/**
 * What the core is told of the form.
 *
 * @param draft - the form
 * @param ask - what is taken
 * @param plan - what the table can be read by
 *
 * @returns what is taken to a file, and how
 */
export const specOf = (
	draft: ExportDraft,
	{ connection, database, estimate, source }: ExportAsk,
	plan: ExportPlan,
): ExportSpec => {
	const strategy = draft.strategy === 'auto' ? plan.strategy : draft.strategy;
	const isRange = strategy === 'range';
	// the stretches are of the key the table has
	const keys = draft.strategy === 'auto' || isRange ? plan.keys : draft.keys;

	return {
		columns: isAsItComes(draft.columns, plan.columns.length)
			? []
			: asColumns(draft.columns),
		connection: connection.id,
		database: database ?? null,
		// how many are so is not known when only some are asked for
		estimate:
			source.type === 'table' && !source.condition
				? (estimate ?? null)
				: null,
		file: draft.file.trim(),
		keys: strategy === 'stream' ? [] : [...keys],
		mostRows: isRange ? 0 : draft.mostRows,
		pageRows: draft.pageRows,
		pageSeconds: draft.pageSeconds,
		readers: isRange ? draft.readers : 0,
		replaces: false,
		restMs: draft.restMs,
		retries: draft.retries,
		source,
		strategy,
		writing: isRange ? { ...draft.writing, partRows: 0 } : draft.writing,
	};
};

/** The mapping of a form, to be used again. */
export const presetOf = (draft: ExportDraft, name: string): ExportPreset => ({
	columns: asColumns(draft.columns),
	name,
	writing: draft.writing,
});

/** How many rows the detail of a table says: `~1.234` is about so many. */
export const estimateOf = (detail = ''): number | undefined => {
	const digits = detail.replaceAll(/\D/gu, '');

	return digits ? Number(digits) : undefined;
};

/** The table, or the query, of what is taken: the last step of its way. */
export const nameOfPath = (path: readonly DbStep[]) => path.at(-1)?.name ?? '';

/** The name of the file of one that was asked for. */
export const fileName = ({ files, spec }: ExportJob) =>
	(files.length === 1 ? files[0]! : spec.file).split(/[/\\]/u).at(-1)!;

/** How many rows it will have, about: nothing when nobody knows. */
export const totalOf = ({
	rows,
	spec: { estimate, mostRows },
}: Pick<ExportJob, 'rows' | 'spec'>): number | undefined => {
	const total =
		mostRows > 0 && estimate !== null
			? Math.min(mostRows, estimate)
			: mostRows || estimate;

	// the table grew, or what the server believed was old: it says nothing any more
	return total && total >= rows ? total : undefined;
};

/** How many seconds it has left, about; nothing when it cannot be told. */
export const secondsLeft = (
	job: Pick<ExportJob, 'rows' | 'spec' | 'speed'>,
): number | undefined => {
	const total = totalOf(job);

	return total && job.speed > 0 ? (total - job.rows) / job.speed : undefined;
};

/** One that is going, or that will by itself. */
export const isGoing = ({ state }: ExportJob) =>
	state === 'running' || state === 'waiting';
