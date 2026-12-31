import { type DbConnection } from '../../../ipc/ipc.model.ts';
import { ENGINES, readWebAddress } from '../engines.ts';
import { hasBothWays } from '../jdbc/jdbc.model.ts';

/** The parts of the form, in the order of its menu. */
export const PARTS = [
	'general',
	'safety',
	'tunnel',
	'driver',
	'options',
] as const;

export type ConnectionPart = (typeof PARTS)[number];

/** What every part of the form is given. */
export interface PartProps {
	change: (more: Partial<DbConnection>) => void;
	connection: DbConnection;
}

/** The options some engines know, which a form offers. */
export const OPTIONS: Readonly<
	Partial<Record<DbConnection['engine'], readonly string[]>>
> = {
	mongodb: ['authSource', 'replicaSet', 'authMechanism'],
	postgres: ['schema'],
	redis: ['separator'],
	sqlserver: ['instance'],
};

/** The options that are a yes or a no, with what the core reads as the yes. */
export const SWITCHES: Readonly<
	Partial<
		Record<
			DbConnection['engine'],
			{ name: 'auth' | 'create' | 'srv'; on: string }
		>
	>
> = {
	mongodb: { name: 'srv', on: 'true' },
	sqlite: { name: 'create', on: 'true' },
	sqlserver: { name: 'auth', on: 'token' },
};

/** Whether an engine takes the certificate of who signs, the one of this side, and a name. */
export const certificatesOf = ({ engine }: DbConnection) => ({
	client: engine !== 'sqlserver',
	/** MongoDB has both in one file. */
	key: engine !== 'sqlserver' && engine !== 'mongodb',
	name: engine !== 'mongodb',
});

/** The parts a connection has: a file has nothing to protect, nor a way to go by. */
export const partsOf = ({ engine }: DbConnection): readonly ConnectionPart[] =>
	PARTS.filter(
		(part) =>
			part === 'general' ||
			part === 'options' ||
			(part === 'driver'
				? engine === 'jdbc' || hasBothWays(engine)
				: ENGINES[engine].fields.includes(
						part === 'safety' ? 'tls' : 'server',
					)),
	);

/** SQL Server names its instances as `machine\instance`. */
const instanceIn = (
	connection: DbConnection,
): Partial<DbConnection> | undefined => {
	const [host = '', instance] = connection.host.split('\\');

	return connection.engine === 'sqlserver' && instance
		? { host, options: { ...connection.options, instance } }
		: undefined;
};

/**
 * A connection as it is kept: only what its engine has.
 *
 * @param given - the one of the form
 *
 * @returns the connection to keep
 */
export const tidyConnection = (given: DbConnection): DbConnection => {
	const connection = { ...given, ...instanceIn(given) };
	const { engine } = connection;
	const has = (field: (typeof ENGINES)[typeof engine]['fields'][number]) =>
		ENGINES[engine].fields.includes(field);
	const isServer = has('server');
	const certificates = certificatesOf(connection);
	// a certificate is only looked at when it is checked
	const isChecked = has('tls') && connection.tls === 'verify';
	const kept = (is: boolean, text: string) => (is ? text.trim() : '');
	const isOnlyJdbc = has('jdbc');
	// one that follows the settings may go by it
	const mayBeJdbc =
		isOnlyJdbc || (hasBothWays(engine) && connection.driver !== 'native');

	return {
		id: connection.id,
		caFile: kept(isChecked, connection.caFile),
		clientCert: kept(
			isChecked && certificates.client,
			connection.clientCert,
		),
		clientKey: kept(isChecked && certificates.key, connection.clientKey),
		color: connection.color,
		connectSeconds: connection.connectSeconds,
		database: connection.database.trim(),
		driver: kept(hasBothWays(engine), connection.driver),
		engine,
		file: kept(has('file'), connection.file),
		folder: connection.folder.trim(),
		host: kept(isServer, connection.host),
		idleMinutes: connection.idleMinutes,
		initSql: kept(ENGINES[engine].isSql, connection.initSql),
		jdbcDriver: kept(isOnlyJdbc, connection.jdbcDriver),
		jdbcFrom: kept(mayBeJdbc, connection.jdbcFrom),
		jdbcProperties: kept(mayBeJdbc, connection.jdbcProperties),
		jdbcUrl: kept(isOnlyJdbc, connection.jdbcUrl),
		name:
			connection.name.trim() ||
			connection.database.trim() ||
			kept(isServer, connection.host) ||
			connection.file.trim().split(/[/\\]/u).at(-1)! ||
			ENGINES[engine].label,
		odbc: kept(has('odbc'), connection.odbc),
		options: Object.fromEntries(
			Object.entries(connection.options).filter(([, value]) =>
				value.trim(),
			),
		),
		port: isServer ? connection.port : 0,
		production: connection.production,
		readOnly: connection.readOnly,
		sshHost: kept(isServer, connection.sshHost),
		sshPort: isServer && connection.sshHost ? connection.sshPort : 0,
		statementSeconds: connection.statementSeconds,
		tls: connection.tls,
		tlsName: kept(isChecked && certificates.name, connection.tlsName),
		urlPrefix: kept(has('urlPrefix'), connection.urlPrefix),
		user: kept(has('user'), connection.user),
	};
};

/**
 * The connection of the form, as it is kept: the address of the web of IRIS written
 * where the server goes is read all the same.
 *
 * @param connection - the one of the form
 *
 * @returns the connection to keep
 */
export const connectionOf = (connection: DbConnection): DbConnection => {
	const web =
		connection.engine === 'iris'
			? readWebAddress(connection.host)
			: undefined;

	return tidyConnection(web ? { ...connection, ...web } : connection);
};

/** What a connection cannot be without, and has not. */
export const missingIn = (
	connection: DbConnection,
): 'database' | 'file' | 'jdbcDriver' | 'jdbcUrl' | 'odbc' | undefined => {
	const { fields } = ENGINES[connection.engine];

	if (fields.includes('file') && !connection.file) return 'file';
	if (fields.includes('odbc') && !connection.odbc) return 'odbc';
	if (fields.includes('jdbc')) {
		if (!connection.jdbcDriver) return 'jdbcDriver';
		if (!connection.jdbcUrl) return 'jdbcUrl';
	}

	return connection.engine === 'iris' && !connection.database
		? 'database'
		: undefined;
};
