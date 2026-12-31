import { type IconName } from '#libs/ui-core';
import {
	type DbCause,
	type DbConnection,
	type DbError,
	type DbServerInfo,
	type DbStage,
} from '../../../ipc/ipc.model.ts';
import { usualPort } from '../engines.ts';

/** The steps to be in a server, in the order they are taken. */
export const STAGES = [
	'server',
	'encryption',
	'credentials',
	'database',
] as const satisfies readonly DbStage[];

export type StepState = 'done' | 'failed' | 'none' | 'now' | 'skipped';

/** How serious what happened is: something to correct, to look at, or to add. */
export type OutcomeTone = 'danger' | 'info' | 'success' | 'warning';

/** Where a person goes to put a cause right: a field of the form, or something done. */
export type Remedy =
	| 'askAccess'
	| 'caFile'
	| 'database'
	/** The part of the form with the driver. */
	| 'driver'
	| 'download'
	| 'host'
	/** Goes by the native engine from now on. */
	| 'native'
	/** Brings a Java for this app. */
	| 'java'
	| 'odbc'
	| 'password'
	| 'port'
	| 'retry'
	| 'sshHost'
	/** Says that a jar may run. */
	| 'trust'
	| 'waitMore';

interface Look {
	icon: IconName;
	tone: OutcomeTone;
	/** What can be done, the first the most likely. */
	remedies: readonly Remedy[];
}

/** How each cause is shown, and what can be done about it. */
export const CAUSES: Readonly<Record<DbCause, Look>> = {
	certificate: {
		icon: 'shield-alert',
		remedies: ['caFile'],
		tone: 'warning',
	},
	database: { icon: 'database', remedies: ['database'], tone: 'danger' },
	driver: { icon: 'download', remedies: ['odbc'], tone: 'info' },
	host: { icon: 'search', remedies: ['host'], tone: 'danger' },
	login: { icon: 'key-round', remedies: ['password'], tone: 'danger' },
	permission: { icon: 'lock', remedies: ['askAccess'], tone: 'warning' },
	port: { icon: 'plug', remedies: ['port'], tone: 'danger' },
	timeout: {
		icon: 'timer',
		remedies: ['retry', 'waitMore'],
		tone: 'warning',
	},
	tunnel: { icon: 'cable', remedies: ['sshHost'], tone: 'warning' },
};

/** What a connection by JDBC may lack, as the core says it. */
const JDBC_REMEDIES = {
	jdbcJava: ['java', 'native'],
	jdbcMissing: ['download', 'native'],
	jdbcOther: ['driver', 'native'],
	jdbcTls: ['native', 'driver'],
	jdbcTrust: ['trust', 'driver'],
} as const satisfies Record<string, readonly Remedy[]>;

export type JdbcProblem = keyof typeof JDBC_REMEDIES;

/**
 * What a connection by JDBC lacks.
 *
 * @param error - why it was not opened
 * @param isJdbc - whether it goes by JDBC
 *
 * @returns what it lacks; nothing when it is not a thing of its driver
 */
export const jdbcProblemOf = (
	{ cause, code = '' }: DbError,
	isJdbc: boolean,
): JdbcProblem | undefined =>
	isJdbc && cause === 'driver'
		? code in JDBC_REMEDIES
			? (code as JdbcProblem)
			: 'jdbcOther'
		: undefined;

/**
 * What can be done about why a connection was not opened, the first the most likely.
 *
 * @param error - why
 * @param connection - what was tried
 * @param isJdbc - whether it goes by JDBC
 *
 * @returns the remedies
 */
export const remediesOf = (
	error: DbError,
	{ engine }: DbConnection,
	isJdbc: boolean,
): readonly Remedy[] => {
	const problem = jdbcProblemOf(error, isJdbc);

	if (problem)
		return JDBC_REMEDIES[problem].filter(
			// some engines have no other way
			(remedy) => remedy !== 'native' || engine !== 'jdbc',
		);

	return error.cause ? CAUSES[error.cause].remedies : [];
};

/** Whether what a try gave is why it is not in. */
export const isFailure = (told: DbError | DbServerInfo): told is DbError =>
	'kind' in told;

/**
 * How each step of a try is.
 *
 * @param steps - what is known of the try
 * @param steps.connection - what is tried
 * @param steps.passed - the steps that were told, with when, in milliseconds
 * @param steps.told - how it ended; nothing while it goes on
 *
 * @returns the state of each step, in their order
 */
export const stepsOf = ({
	connection,
	passed,
	told,
}: {
	connection: DbConnection;
	passed: ReadonlyMap<DbStage, number>;
	told?: DbError | DbServerInfo;
}): Array<{ stage: DbStage; state: StepState }> => {
	// one that is taken has the ones before it behind, though its driver tells no more
	const last = STAGES.findLastIndex((stage) => passed.has(stage));
	const isPlain = connection.tls === 'off';
	const isSkipped = (stage: DbStage) => isPlain && stage === 'encryption';
	const next = STAGES.findIndex(
		(stage, index) => index > last && !isSkipped(stage),
	);
	const failed =
		told && isFailure(told)
			? told.stage
				? STAGES.indexOf(told.stage)
				: next
			: -1;

	return STAGES.map((stage, index) => {
		const isBehind = told
			? !isFailure(told) || index < failed
			: index < next || next === -1;

		return {
			stage,
			state:
				failed === index
					? 'failed'
					: isBehind
						? isSkipped(stage)
							? 'skipped'
							: 'done'
						: !told && index === next
							? 'now'
							: 'none',
		};
	});
};

/** What the words of a cause name. */
export interface CauseFacts {
	database: string;
	host: string;
	port: number;
	seconds: number;
	ssh: string;
	user: string;
}

/**
 * The names a cause is told with.
 *
 * @param connection - what was tried
 * @param usualSeconds - how long the settings wait
 * @param isJdbc - whether it goes by JDBC
 *
 * @returns the facts
 */
export const factsOf = (
	connection: DbConnection,
	usualSeconds: number,
	isJdbc = false,
): CauseFacts => ({
	database: connection.database,
	host: connection.host || 'localhost',
	port: connection.port || usualPort(connection, isJdbc),
	seconds: connection.connectSeconds || usualSeconds,
	ssh: connection.sshHost,
	user: connection.user,
});
