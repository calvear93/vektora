import {
	type DbCell,
	type DbColumn,
	type DbError,
	type DbEvent,
	type DbRisk,
} from '../../ipc/ipc.model.ts';

/** What a statement gave: its rows, as they come. */
export interface ResultSet {
	columns: DbColumn[];
	/** Tells it from the others of the run. */
	id: string;
	/** Whether no more rows come. */
	isWhole: boolean;
	rows: DbCell[][];
	/** The place of its statement in the script. */
	statement: number;
	truncated?: 'bytes' | 'rows';
}

/** A statement of a run, and how it went. */
export interface StatementRun {
	line: number;
	notices: string[];
	risk: DbRisk;
	status: 'done' | 'failed' | 'running';
	text: string;
	affected?: number;
	elapsedMs?: number;
	error?: DbError;
}

/** A place in a text, from 1. */
export interface TextPlace {
	column: number;
	line: number;
}

/** What the last run of an editor did, or does. */
export interface Run {
	/** Where what was run begins in its editor: only a part of it may be run. */
	at: TextPlace;
	isRunning: boolean;
	results: ResultSet[];
	startedAt: number;
	statements: StatementRun[];
	/** Why nothing was run. */
	error?: DbError;
}

/**
 * A run that begins.
 *
 * @param startedAt - when, in milliseconds
 * @param at - where what is run begins in its editor
 *
 * @returns the run
 */
export const newRun = (
	startedAt: number,
	at: TextPlace = { column: 1, line: 1 },
): Run => ({
	at,
	isRunning: true,
	results: [],
	startedAt,
	statements: [],
});

/**
 * A place of what was run, as its editor counts.
 *
 * @param at - where what was run begins
 * @param place - the place in it
 *
 * @returns the place in the editor
 */
export const placeFrom = (at: TextPlace, place: TextPlace): TextPlace => ({
	column: place.line === 1 ? at.column + place.column - 1 : place.column,
	line: at.line + place.line - 1,
});

/**
 * What a run is once something of it is told.
 *
 * @param run - the run until now
 * @param event - what is told
 *
 * @returns the run
 */
export const withEvent = (run: Run, event: DbEvent): Run => {
	const at = event.statement;
	const known = run.statements[at];
	const change = (more: Partial<StatementRun>): Run =>
		known
			? {
					...run,
					statements: run.statements.with(at, { ...known, ...more }),
				}
			: run;

	switch (event.type) {
		case 'started': {
			const statements = [...run.statements];

			statements[at] = {
				line: event.line,
				notices: [],
				risk: event.risk,
				status: 'running',
				text: event.text,
			};

			return { ...run, statements };
		}
		case 'notice':
			return change({ notices: [...(known?.notices ?? []), event.text] });
		case 'done':
			return change({
				affected: event.affected,
				elapsedMs: event.elapsedMs,
				status: 'done',
			});
		case 'failed':
			return known
				? change({
						elapsedMs: event.elapsedMs,
						error: event.error,
						status: 'failed',
					})
				: { ...run, error: event.error };
		case 'columns': {
			const id = `${at}:${event.result}`;
			const place = run.results.findIndex((result) => result.id === id);

			// more of them, once the rows have something the first ones did not
			if (place !== -1)
				return {
					...run,
					results: run.results.with(place, {
						...run.results[place]!,
						columns: event.columns,
					}),
				};

			return {
				...run,
				results: [
					...run.results,
					{
						columns: event.columns,
						id,
						isWhole: false,
						rows: [],
						statement: at,
					},
				],
			};
		}
		case 'rows':
		case 'resultEnd': {
			const id = `${at}:${event.result}`;
			const place = run.results.findIndex((result) => result.id === id);
			const result = run.results[place];

			if (!result) return run;

			return {
				...run,
				results: run.results.with(
					place,
					event.type === 'rows'
						? { ...result, rows: [...result.rows, ...event.rows] }
						: {
								...result,
								isWhole: true,
								truncated: event.truncated,
							},
				),
			};
		}
	}
};

/**
 * A run that is over, however it ended.
 *
 * @param run - the run
 * @param error - why it was not all run
 *
 * @returns the run, with nothing left as if it went on
 */
export const endRun = (run: Run, error?: DbError): Run => {
	const isTold = run.statements.some(({ status }) => status === 'failed');

	return {
		...run,
		isRunning: false,
		error: run.error ?? (isTold ? undefined : error),
		results: run.results.map((result) => ({ ...result, isWhole: true })),
		statements: run.statements.map((statement) =>
			statement.status === 'running'
				? { ...statement, error, status: error ? 'failed' : 'done' }
				: statement,
		),
	};
};
