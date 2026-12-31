import {
	type DbConnection,
	type DbEngine,
	type JdbcConfig,
	type JdbcDriver,
	type JdbcDriverInfo,
	type JdbcState,
} from '../../../ipc/ipc.model.ts';

/** The engines that are reached both ways: by the native engine and by JDBC. */
export const BOTH_WAYS = [
	'postgres',
	'sqlserver',
	'mysql',
	'iris',
] as const satisfies readonly DbEngine[];

/** Whether a connection may choose between the native engine and JDBC. */
export const hasBothWays = (engine: DbEngine) =>
	(BOTH_WAYS as readonly DbEngine[]).includes(engine);

/** The driver a connection goes by, by its id. */
export const driverIdOf = ({ engine, jdbcDriver }: DbConnection) =>
	engine === 'jdbc' ? jdbcDriver : engine;

/** Whether an engine goes by JDBC when its connection says nothing. */
export const isUsuallyJdbc = (
	config: JdbcConfig | undefined,
	engine: DbEngine,
) => config?.engines.includes(engine) ?? false;

/**
 * Whether a connection goes by its JDBC driver: what it says, or else the settings. The
 * core has the same.
 *
 * @param config - the settings of JDBC
 * @param connection - the connection
 *
 * @returns whether it does
 */
export const isByJdbc = (
	config: JdbcConfig | undefined,
	{ driver, engine }: DbConnection,
) =>
	engine === 'jdbc' ||
	(hasBothWays(engine) &&
		(driver ? driver === 'jdbc' : isUsuallyJdbc(config, engine)));

/** Whether what is said of a driver is a file of this machine, and not a version. */
export const isJar = (from: string) => /\.jar$/iu.test(from.trim());

/** What the driver of a connection is said to be, when there is any. */
export const infoOf = (
	state: JdbcState | undefined,
	id: string,
): JdbcDriverInfo | undefined => state?.drivers.find((one) => one.id === id);

const NOTHING: JdbcDriver = {
	artifact: '',
	class: '',
	jar: '',
	name: '',
	version: '',
};

/**
 * The settings with something said of a driver. One of which nothing is said is left
 * out, for the ones that are known to be as they come.
 *
 * @param config - the settings
 * @param id - the driver
 * @param change - what is said
 *
 * @returns the settings
 */
export const withDriver = (
	config: JdbcConfig,
	id: string,
	change: Partial<JdbcDriver>,
): JdbcConfig => {
	const { [id]: before = NOTHING, ...rest } = config.drivers;
	const driver = { ...before, ...change };

	return {
		...config,
		drivers: Object.values(driver).some(Boolean)
			? { ...rest, [id]: driver }
			: rest,
	};
};

/** The settings with an engine going by JDBC when nothing else is said, or not. */
export const withEngine = (
	config: JdbcConfig,
	engine: DbEngine,
	isJdbc: boolean,
): JdbcConfig => ({
	...config,
	engines: BOTH_WAYS.filter((id) =>
		id === engine ? isJdbc : config.engines.includes(id),
	),
});

/** Whether a text can be the name of a driver in a repository: `group:name`. */
export const isArtifact = (text: string) =>
	/^[\w-]+(?:\.[\w-]+)*:[\w-]+(?:\.[\w-]+)*$/u.test(text.trim());

/** Whether drivers can be downloaded from an address: what comes is run. */
export const isSourceUrl = (text: string) =>
	URL.parse(text.trim())?.protocol === 'https:';

/** The name of a file, without where it is. */
export const fileOf = (path: string) => path.split(/[/\\]/u).at(-1) ?? path;
