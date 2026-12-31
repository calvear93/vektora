import { TABLES } from './data.demo.ts';
import {
	type DbCell,
	type DbColumnInfo,
	type ExportJob,
	type ExportsBridge,
	type ExportSpec,
} from './ipc.model.ts';

/** How many rows the preview says a table has, to see it go. */
const ROWS = 10_482_113;
/** How many it writes each time it moves. */
const STEP = 420_000;

const tableOf = ({ source }: ExportSpec) =>
	TABLES[
		source.type === 'table'
			? (source.path.at(-1)?.name ?? '')
			: (/\bfrom\s+(?:\w+\.)?(?<name>\w+)/iu.exec(source.text)?.groups
					?.name ?? '')
	];

/** The rows as the file would have them: the core does it better, with all its cases. */
const written = (
	{ columns, writing }: ExportSpec,
	known: readonly DbColumnInfo[],
	rows: readonly DbCell[][],
) => {
	const own =
		columns.length > 0
			? columns
			: known.map(({ name }) => ({ fixed: '', from: name, name }));
	const cells = (row: readonly DbCell[]) =>
		own.map(({ fixed, from }) =>
			from === null
				? fixed
				: (row[known.findIndex(({ name }) => name === from)] ?? null),
		);

	if (writing.format === 'json' || writing.format === 'jsonLines') {
		const objects = rows.map((row) => {
			const made: Record<string, unknown> = {};

			for (const [place, value] of cells(row).entries()) {
				const way = own[place]!.name.split('.');
				let at = made;

				for (const step of way.slice(0, -1))
					at = (at[step] ??= {}) as Record<string, unknown>;
				if (value !== null || !writing.skipsNull)
					at[way.at(-1)!] = value;
			}

			return JSON.stringify(made);
		});

		return writing.format === 'json'
			? `[\n${objects.join(',\n')}\n]\n`
			: `${objects.join('\n')}\n`;
	}

	const by = writing.format === 'tsv' ? '\t' : writing.separator;
	const lines = rows.map((row) =>
		cells(row)
			.map((value) => (value === null ? writing.nullText : String(value)))
			.join(by),
	);

	return [
		...(writing.hasHeader ? [own.map(({ name }) => name).join(by)] : []),
		...lines,
	].join('\n');
};

/**
 * The exports of the browser preview: they go in memory and write no file. One whose file
 * is called `cut` loses its connection halfway.
 *
 * @returns exports of the preview
 */
export const createDemoExports = (): ExportsBridge => {
	const jobs = new Map<string, ExportJob>();
	const heard = new Set<(job: ExportJob) => void>();
	const gone = new Set<(id: string) => void>();
	const change = (id: string, more: Partial<ExportJob>) => {
		const job = jobs.get(id);

		if (!job) return;

		const next = { ...job, ...more };

		jobs.set(id, next);
		for (const tell of heard) tell(structuredClone(next));
	};
	const go = (id: string) => {
		const timer = setInterval(() => {
			const job = jobs.get(id);

			if (job?.state !== 'running') return clearInterval(timer);

			const total = job.spec.mostRows || ROWS;
			const rows = Math.min(job.rows + STEP, total);
			const isCut =
				job.spec.file.includes('cut') &&
				rows > total / 3 &&
				job.rows <= total / 3;

			change(id, {
				bytes: rows * 64,
				elapsed: job.elapsed + 200,
				error: isCut ? { kind: 'lost', message: 'the connection was lost' } : null,
				rows,
				speed: 42_000,
				state: isCut ? 'failed' : rows >= total ? 'done' : 'running',
			});
		}, 200);
	};

	return {
		folder: () => Promise.resolve(String.raw`C:\Users\ana\Downloads`),
		list: () => Promise.resolve(structuredClone([...jobs.values()])),
		onChanged: (handler) => {
			heard.add(handler);

			return Promise.resolve(() => void heard.delete(handler));
		},
		onGone: (handler) => {
			gone.add(handler);

			return Promise.resolve(() => void gone.delete(handler));
		},
		pause: (id) => {
			change(id, { speed: 0, state: 'paused' });

			return Promise.resolve();
		},
		pick: (file) => Promise.resolve(file.replace(/(?=\.\w+$)/u, '-2')),
		plan: (_id, path) => {
			const columns = TABLES[path.at(-1)?.name ?? '']?.columns ?? [];
			const keys = columns
				.filter(({ primaryKey }) => primaryKey)
				.map(({ name }) => name);

			return Promise.resolve({
				columns,
				engine: 'postgres',
				hasStretches: keys.length === 1,
				keys,
				strategy: keys.length > 0 ? 'key' : 'stream',
			});
		},
		preview: (spec) => {
			const table = tableOf(spec);

			return Promise.resolve(
				table
					? written(spec, table.columns, table.rows.slice(0, 5))
					: '',
			);
		},
		remove: (id) => {
			jobs.delete(id);
			for (const tell of gone) tell(id);

			return Promise.resolve();
		},
		resume: (id, again) => {
			change(id, {
				error: null,
				...(again && { bytes: 0, elapsed: 0, rows: 0 }),
				state: 'running',
			});
			go(id);

			return Promise.resolve();
		},
		start: (spec) => {
			if (spec.file.includes('taken') && !spec.replaces)
				return Promise.reject(
					Object.assign(new Error(`${spec.file} is there already`), {
						code: 'exists',
						kind: 'settings',
					}),
				);

			const job: ExportJob = {
				id: crypto.randomUUID(),
				attempt: 0,
				bytes: 0,
				canResume: spec.strategy !== 'stream',
				created: Date.now(),
				elapsed: 0,
				error: null,
				files: [spec.file],
				pageRows: 20_000,
				rows: 0,
				spec,
				speed: 0,
				state: 'running',
			};

			jobs.set(job.id, job);
			go(job.id);

			return Promise.resolve(structuredClone(job));
		},
	};
};
