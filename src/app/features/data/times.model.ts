import { type DataConfig, type DbConnection } from '../../ipc/ipc.model.ts';

/** How long a statement may take, among what is offered, in seconds; 0 for no limit. */
export const STATEMENT_SECONDS = [30, 60, 300, 900, 3600, 0] as const;

/**
 * How long a statement of a connection may take, in milliseconds.
 *
 * @param connection - what the connection says: 0 for the settings, less for no limit
 * @param usual - what the settings say
 *
 * @returns the time, as the core takes it: 0 for as long as it needs
 */
export const statementMs = (
	{ statementSeconds }: Pick<DbConnection, 'statementSeconds'>,
	usual: Pick<DataConfig, 'statementSeconds'> | undefined,
): number =>
	Math.max(0, statementSeconds || (usual?.statementSeconds ?? 0)) * 1000;
