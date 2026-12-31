import { newConnection } from '../features/data/engines.ts';
import { readLook } from '../features/data/look.model.ts';
import {
	type DataBridge,
	type DbCell,
	type DbColumn,
	type DbColumnInfo,
	type DbConnection,
	type DbConnectionInfo,
	type DbField,
	type DbNode,
	type DbRisk,
	type DbStage,
	type DbStatement,
} from './ipc.model.ts';
import { createDemoJdbc } from './jdbc.demo.ts';

/** A table of the preview. */
interface DemoTable {
	columns: DbColumnInfo[];
	rows: DbCell[][];
}

const column = (
	name: string,
	type: string,
	more: Partial<DbColumnInfo> = {},
): DbColumnInfo => ({
	name,
	nullable: false,
	primaryKey: false,
	type,
	...more,
});

const CITIES = ['Valdivia', 'Arica', 'Coquimbo', 'Temuco', 'Punta Arenas'];
const NAMES = [
	'Ana Rojas',
	'Bruno Díaz',
	'Carla Soto',
	'Diego Peña',
	'Elisa Vera',
];

export const TABLES: Readonly<Record<string, DemoTable>> = {
	customers: {
		columns: [
			column('id', 'integer', { primaryKey: true }),
			column('name', 'text'),
			column('city', 'text', { nullable: true }),
			column('preferences', 'jsonb', { nullable: true }),
			column('active', 'boolean'),
			column('created_at', 'timestamptz'),
		],
		rows: Array.from({ length: 3200 }, (_, index) => [
			index + 1,
			NAMES[index % NAMES.length]!,
			index % 7 === 3 ? null : CITIES[index % CITIES.length]!,
			index % 4 === 0
				? null
				: `{"language":"es","news":${index % 3 === 0},"tags":["n${index % 9}"]}`,
			index % 5 !== 0,
			`2026-0${(index % 9) + 1}-1${index % 10}T09:30:00Z`,
		]),
	},
	orders: {
		columns: [
			column('id', 'integer', { primaryKey: true }),
			column('customer_id', 'integer', {
				foreignKey: 'public.customers.id',
			}),
			column('total', 'numeric(12,2)'),
			column('status', 'text'),
		],
		rows: Array.from({ length: 640 }, (_, index) => [
			index + 1,
			(index % 90) + 1,
			`${(index * 37) % 900}.${10 + (index % 90)}`,
			['paid', 'sent', 'waiting'][index % 3]!,
		]),
	},
};

const KINDS: Readonly<Record<string, DbColumn['kind']>> = {
	boolean: 'bool',
	integer: 'number',
	jsonb: 'json',
	timestamptz: 'date',
};

const shownColumns = (table: DemoTable, names?: readonly string[]) =>
	table.columns
		.filter(({ name }) => !names || names.includes(name))
		.map(({ name, type }): DbColumn => ({
			kind:
				KINDS[type] ?? (type.startsWith('numeric') ? 'number' : 'text'),
			name,
			type,
		}));

/** What a statement of the preview may do: only the words that a check writes. */
const riskOf = (text: string): DbRisk => {
	if (/^\s*(?:drop|flushall|truncate)\b/iu.test(text)) return 'destroys';
	if (/^\s*(?:delete|update)\b/iu.test(text))
		return /\bwhere\b/iu.test(text) ? 'write' : 'writeWithoutCondition';

	return /^\s*(?:alter|create|del|insert|set)\b/iu.test(text)
		? 'write'
		: 'read';
};

/** The statements of a script: apart by `;`, or by lines for what is not SQL. */
const splitIn = (script: string, isLines: boolean): DbStatement[] => {
	const found: DbStatement[] = [];

	for (const match of script.matchAll(isLines ? /[^\n]+/gu : /[^;]+/gu)) {
		const text = match[0].trim();

		if (!text) continue;

		const start = match.index + match[0].indexOf(text);
		const before = script.slice(0, start).split('\n');

		found.push({
			at: { column: before.at(-1)!.length + 1, line: before.length },
			end: start + text.length,
			risk: riskOf(text),
			start,
			text,
		});
	}

	return found;
};

/** Whether a row is as a condition says: `"name" = value` or `IS NULL`, joined by AND. */
const isAsAsked = (
	row: readonly DbCell[],
	columns: readonly DbColumnInfo[],
	condition: string,
) =>
	condition.split(' AND ').every((part) => {
		const [name, value] = part
			.replaceAll(/["()]/gu, '')
			.split(/ = | IS /u, 2);
		const cell = row[columns.findIndex((one) => one.name === name)];

		return value === 'NULL'
			? cell === null
			: String(cell) === value?.replaceAll("'", '');
	});

const refuse = (error: object) =>
	// what the core rejects with is an error with its kind and its place
	Object.assign(new Error((error as { message: string }).message), error);

/**
 * The databases of the browser preview: a shop in memory, once to work with and once as
 * production. It understands the few statements a person tries first.
 *
 * @returns databases of the preview
 */
export const createDemoData = (): DataBridge => {
	let connections: DbConnectionInfo[] = [
		{
			...newConnection('postgres'),
			id: 'shop',
			database: 'shop',
			hasPassword: true,
			host: 'localhost',
			name: 'Shop',
			readOnly: false,
			tls: 'off',
			user: 'ana',
		},
		{
			...newConnection('postgres'),
			id: 'shop-live',
			database: 'shop',
			hasPassword: true,
			host: 'db.example.com',
			name: 'Shop live',
			production: true,
			readOnly: false,
			user: 'ana',
		},
		{
			...newConnection('redis'),
			id: 'cache',
			hasPassword: false,
			host: 'cache.example.com',
			name: 'Cache',
		},
	];
	const stops = new Map<string, () => void>();
	const wait = (ms: number) =>
		new Promise<void>((resolve) => {
			setTimeout(resolve, ms);
		});
	const known = (id: string) => {
		const connection = connections.find((one) => one.id === id);

		if (!connection)
			throw refuse({
				kind: 'settings',
				message: 'there is no such connection',
			});

		return connection;
	};
	const jdbc = createDemoJdbc();
	const reach = async (
		connection: DbConnection,
		onStep?: (stage: DbStage) => void,
	) => {
		const { database, host, id, user } = connection;
		let isStopped = false;
		const step = async (stage: DbStage) => {
			await wait(host.includes('slow') ? 4000 : 60);
			if (isStopped)
				throw refuse({ kind: 'cancelled', message: 'it was stopped' });

			return stage;
		};
		const fail = (error: object) => {
			throw refuse({ kind: 'connect', ...error });
		};

		stops.set(`opening:${id}`, () => {
			isStopped = true;
		});

		const isOnlyJdbc = connection.engine === 'jdbc';
		const lack =
			(isOnlyJdbc || connection.driver === 'jdbc') &&
			jdbc.lackOf(
				isOnlyJdbc ? connection.jdbcDriver : connection.engine,
				connection.jdbcFrom,
			);

		if (lack)
			fail({
				cause: 'driver',
				code: lack,
				hint: lack === 'jdbcTrust' ? connection.jdbcFrom : undefined,
				message: 'the JDBC driver cannot be used yet',
				stage: 'server',
			});
		await step('server');
		if (host.includes('nowhere'))
			fail({
				cause: 'host',
				hint: 'Check the server and its port.',
				message: `could not reach ${host}`,
				stage: 'server',
			});
		if (host.includes('stopped'))
			fail({
				cause: 'port',
				message: 'Connection refused (os error 10061)',
				stage: 'server',
			});
		if (host.includes('silent'))
			fail({
				cause: 'timeout',
				message: 'the server did not answer in 30 seconds',
				stage: 'server',
			});
		onStep?.('server');
		if (host.includes('self-signed') && !connection.caFile)
			fail({
				cause: 'certificate',
				message: 'invalid peer certificate: UnknownIssuer',
				stage: 'encryption',
			});
		if (connection.tls !== 'off') onStep?.(await step('encryption'));
		if (user === 'nobody')
			fail({
				cause: 'login',
				code: '28P01',
				message: 'password authentication failed for user "nobody"',
				stage: 'credentials',
			});
		if (user === 'guest')
			fail({
				cause: 'permission',
				code: '42501',
				message: 'permission denied for database',
				stage: 'database',
			});
		onStep?.(await step('credentials'));
		if (database === 'missing')
			fail({
				cause: 'database',
				code: '3D000',
				message: 'database "missing" does not exist',
				stage: 'database',
			});
		onStep?.('database');

		return {
			connectMs: 24,
			latencyMs: 3,
			server: 'PostgreSQL 18.1 (preview)',
		};
	};

	return {
		cancel: (id, editor = '') => {
			const stop = stops.get(`${id}:${editor}`);

			stop?.();

			return Promise.resolve(stop !== undefined);
		},
		children: async (id, path) => {
			await wait(40);

			const { engine } = known(id);
			const last = path.at(-1);

			if (engine === 'redis')
				return path.length === 0
					? [
							{
								detail: '3',
								hasChildren: true,
								kind: 'database',
								name: '0',
							},
						]
					: last?.kind === 'database'
						? [
								{
									hasChildren: true,
									kind: 'prefix',
									name: 'user:',
								},
								{
									detail: 'string',
									hasChildren: false,
									kind: 'key',
									name: 'version',
								},
							]
						: [
								{
									detail: 'hash',
									hasChildren: false,
									kind: 'key',
									name: 'user:1',
								},
								{
									detail: 'hash',
									hasChildren: false,
									kind: 'key',
									name: 'user:2',
								},
							];
			if (!last)
				return [
					'public',
					...(id === 'shop-live' ? ['archive', 'stock'] : []),
					'information_schema',
				].map((name) => ({ hasChildren: true, kind: 'schema', name }));
			if (last.name === 'archive' || last.name === 'stock')
				return ['orders_2024', 'orders_2025', 'tmp_orders'].map(
					(name) => ({
						hasChildren: true,
						kind: 'table',
						name: last.name === 'stock' ? `${name}_stock` : name,
					}),
				);
			if (last.kind === 'schema')
				return [
					...Object.entries(TABLES).map(
						([name, { rows }]): DbNode => ({
							detail: `~${rows.length}`,
							hasChildren: true,
							kind: 'table',
							name,
						}),
					),
					{ hasChildren: true, kind: 'table', name: 'tmp_load' },
					{ hasChildren: true, kind: 'view', name: 'best_customers' },
					{
						hasChildren: false,
						kind: 'routine',
						name: 'close_month',
					},
				];

			return (TABLES[last.name]?.columns ?? []).map((info): DbNode => ({
				column: info,
				detail: info.type,
				hasChildren: false,
				kind: 'column',
				name: info.name,
			}));
		},
		blueprint: () =>
			Promise.resolve({
				enums: [],
				missing: ['parameters'],
				indexes: [
					{
						columns: [{ text: 'customer_id' }, { text: 'status' }],
						isPrimary: false,
						isUnique: false,
						name: 'orders_by_customer',
						schema: 'public',
						table: 'orders',
					},
				],
				keys: [
					{
						columns: ['customer_id'],
						onDelete: 'cascade',
						schema: 'public',
						table: 'orders',
						toColumns: ['id'],
						toSchema: 'public',
						toTable: 'customers',
					},
				],
				routines: [
					{
						body: "SELECT * FROM orders WHERE status = 'waiting'",
						kind: 'view',
						name: 'waiting_orders',
						parameters: [],
						schema: 'public',
					},
				],
			}),
		close: () => Promise.resolve(),
		columns: (id) =>
			Promise.resolve(
				known(id).engine === 'redis'
					? []
					: Object.entries(TABLES).map(([table, { columns }]) => ({
							columns,
							schema: 'public',
							table,
						})),
			),
		connect: (id, onStep) => reach(known(id), onStep),
		ddl: (_id, path) => {
			const name = path.at(-1)!.name;

			return Promise.resolve(
				`CREATE TABLE public.${name} (\n${(TABLES[name]?.columns ?? [])
					.map(
						({ name: own, nullable, primaryKey, type }) =>
							`  ${own} ${type}${nullable ? '' : ' NOT NULL'}${primaryKey ? ' PRIMARY KEY' : ''}`,
					)
					.join(',\n')}\n);`,
			);
		},
		edit: async ({ changes, id, path }) => {
			await wait(60);
			if (known(id).readOnly)
				throw refuse({
					kind: 'refused',
					message: 'this connection only reads',
				});

			const table = TABLES[path.at(-1)!.name]!;
			const placeOf = (name: string) =>
				table.columns.findIndex((one) => one.name === name);
			const rows = table.rows.map((row) => [...row]);
			const failed = (at: number, code: string, message: string) => ({
				at,
				error: { code, kind: 'refused' as const, message },
				type: 'failed' as const,
			});

			for (const [at, change] of changes.entries()) {
				if (change.type === 'insert') {
					const row = table.columns.map(({ primaryKey }) =>
						primaryKey ? rows.length + 1 : null,
					) as DbCell[];

					for (const { column: name, value } of change.values)
						row[placeOf(name)] = value;
					rows.push(row);
					continue;
				}

				const row = rows.findIndex((one) =>
					change.key.every(
						({ column: name, value }) =>
							one[placeOf(name)] === value,
					),
				);

				if (row === -1)
					return failed(at, 'rowNotOne', '0 rows have that key');
				if (change.type === 'delete') {
					rows.splice(row, 1);
					continue;
				}
				// as if somebody had been quicker
				if (change.after.some(({ value }) => value === 'too late'))
					return failed(
						at,
						'rowChanged',
						'status has another value by now',
					);
				for (const { column: name, value } of change.after)
					rows[row]![placeOf(name)] = value;
			}
			table.rows.splice(0, table.rows.length, ...rows);

			return { rows: changes.length, type: 'saved' };
		},
		editText: (_engine, { changes, path }) => {
			const text = (value: DbCell) =>
				typeof value === 'string'
					? `'${value.replaceAll("'", "''")}'`
					: String(value ?? 'NULL');
			const all = (fields: DbField[], by: string) =>
				fields
					.map(
						({ column: name, value }) =>
							`"${name}" = ${text(value)}`,
					)
					.join(by);
			const table = `"public"."${path.at(-1)!.name}"`;

			return Promise.resolve(
				changes.map((change) => {
					if (change.type === 'delete')
						return `DELETE FROM ${table} WHERE ${all(change.key, ' AND ')}`;
					if (change.type === 'update')
						return `UPDATE ${table} SET ${all(change.after, ', ')} WHERE ${all(change.key, ' AND ')}`;

					const names = change.values.map(({ column: name }) =>
						JSON.stringify(name),
					);
					const values = change.values.map(({ value }) => text(value));

					return `INSERT INTO ${table} (${names.join(', ')}) VALUES (${values.join(', ')})`;
				}),
			);
		},
		list: () => Promise.resolve(structuredClone(connections)),
		jdbc: jdbc.bridge,
		odbcSources: () =>
			Promise.resolve({
				dataSources: [{ driver: 'SQL Server', name: 'Archive' }],
				drivers: ['SQL Server'],
			}),
		remove: (id) => {
			connections = connections.filter((one) => one.id !== id);

			return Promise.resolve(structuredClone(connections));
		},
		run: async ({ editor, id, options, script }, onEvent) => {
			const { engine, readOnly } = known(id);
			const isLines = engine === 'redis';
			const statements = splitIn(script, isLines);
			const order: DbRisk[] = [
				'read',
				'write',
				'writeWithoutCondition',
				'destroys',
			];

			for (const { at, risk } of statements) {
				if (readOnly && risk !== 'read')
					throw refuse({
						kind: 'refused',
						message:
							'this connection only reads, and this may write',
						position: at,
					});
				if (order.indexOf(risk) > order.indexOf(options.allowed))
					throw refuse({
						code: 'toConfirm',
						kind: 'refused',
						message: 'somebody has to say yes first',
						position: at,
					});
			}

			let isStopped = false;
			let wake: (() => void) | undefined;

			stops.set(`${id}:${editor}`, () => {
				isStopped = true;
				wake?.();
			});

			for (const [
				statement,
				{ at, risk, text },
			] of statements.entries()) {
				const fail = (error: object) => {
					const full = refuse(error);

					onEvent({
						elapsedMs: 4,
						error: { ...error, message: full.message } as never,
						statement,
						type: 'failed',
					});
					stops.delete(`${id}:${editor}`);

					return full;
				};

				onEvent({
					line: at.line,
					risk,
					statement,
					text,
					type: 'started',
				});
				await wait(20);

				if (/pg_sleep/iu.test(text) && !isStopped)
					await new Promise<void>((resolve) => {
						wake = resolve;
						setTimeout(resolve, 20_000);
					});
				if (isStopped)
					throw fail({
						kind: 'cancelled',
						message: 'it was stopped',
					});

				if (risk !== 'read') {
					onEvent({
						affected: 1,
						elapsedMs: 6,
						statement,
						type: 'done',
					});
					continue;
				}

				const from =
					/\bfrom\s+(?:"?public"?\.)?"?(?<name>\w+)"?/iu.exec(text);
				const table = isLines
					? {
							columns: [column('value', 'text')],
							rows: [
								['name'],
								['Ana Rojas'],
								['city'],
								['Valdivia'],
							],
						}
					: from
						? TABLES[from.groups!.name!]
						: {
								columns: [column('?column?', 'integer')],
								rows: [[1]],
							};

				if (!table) {
					const place = text.slice(0, from!.index).split('\n');

					throw fail({
						code: '42P01',
						kind: 'server',
						message: `relation "${from!.groups!.name!}" does not exist`,
						position: {
							column: 1,
							line: at.line + place.length - 1,
						},
					});
				}

				const limit = Number(
					/\blimit\s+(?<limit>\d+)/iu.exec(text)?.groups?.limit ??
						Infinity,
				);
				const look = readLook(engine, `${text};`);
				const condition = look?.condition;
				const offset = look?.offset ?? 0;
				const all = (table.rows as DbCell[][])
					.filter(
						(row) =>
							!condition ||
							isAsAsked(
								row,
								table.columns as DbColumnInfo[],
								condition,
							),
					)
					.toSorted((one, other) => {
						for (const { column, isDescending } of look?.order ??
							[]) {
							const at = (
								table.columns as DbColumnInfo[]
							).findIndex(({ name }) => name === column);
							const order = String(one[at]).localeCompare(
								String(other[at]),
								undefined,
								{ numeric: true },
							);

							if (order !== 0)
								return isDescending ? -order : order;
						}

						return 0;
					})
					.slice(offset, offset + limit);
				const rows = all.slice(0, options.limits.maxRows);

				onEvent({
					columns: shownColumns(table as DemoTable),
					result: 0,
					statement,
					type: 'columns',
				});
				for (let first = 0; first < rows.length; first += 500)
					onEvent({
						result: 0,
						rows: rows.slice(first, first + 500),
						statement,
						type: 'rows',
					});
				onEvent({
					result: 0,
					rows: rows.length,
					statement,
					truncated: rows.length < all.length ? 'rows' : undefined,
					type: 'resultEnd',
				});
				onEvent({ elapsedMs: 12, statement, type: 'done' });
			}

			stops.delete(`${id}:${editor}`);
		},
		save: (connection, password) => {
			const before = connections.find(({ id }) => id === connection.id);
			const saved: DbConnectionInfo = {
				...connection,
				hasPassword:
					password === undefined
						? (before?.hasPassword ?? false)
						: password !== '',
			};

			connections = before
				? connections.map((one) => (one === before ? saved : one))
				: [...connections, saved];

			return Promise.resolve(structuredClone(connections));
		},
		split: (engine, script) =>
			Promise.resolve(splitIn(script, engine === 'redis')),
		sshHosts: () => Promise.resolve(['bastion', 'build-box']),
		stopOpening: (id) => {
			stops.get(`opening:${id}`)?.();

			return Promise.resolve();
		},
		test: (connection, _password, onStep) => reach(connection, onStep),
	};
};
