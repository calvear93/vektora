import { expect, test } from 'vitest';
import { newConnection, targetOf } from '../engines.ts';
import { statementMs } from '../times.model.ts';
import { connectionOf, missingIn, partsOf } from './connection.model.ts';
import { stepsOf } from './outcome.model.ts';

test('a connection is kept with only what its engine has', () => {
	const tidy = connectionOf({
		...newConnection('sqlite'),
		caFile: 'a.pem',
		file: ' C:/shop.db ',
		host: 'left.from.another',
		sshHost: 'bastion',
		sshPort: 4000,
	});

	expect(tidy).toMatchObject({
		caFile: '',
		file: 'C:/shop.db',
		host: '',
		name: 'shop.db',
		sshHost: '',
		sshPort: 0,
	});
	expect(partsOf(tidy)).toStrictEqual(['general', 'options']);
});

test('certificates are only kept while they are checked', () => {
	const given = {
		...newConnection('postgres'),
		caFile: 'a.pem',
		tlsName: 'db',
	};

	expect(connectionOf(given)).toMatchObject({
		caFile: 'a.pem',
		tlsName: 'db',
	});
	expect(connectionOf({ ...given, tls: 'insecure' })).toMatchObject({
		caFile: '',
		tlsName: '',
	});
});

test('an instance of SQL Server is read from the name of its machine', () => {
	const tidy = connectionOf({
		...newConnection('sqlserver'),
		host: String.raw`box\SALES`,
	});

	expect(tidy.host).toBe('box');
	expect(tidy.options).toStrictEqual({ instance: 'SALES' });
});

test('the way is a part of where a password may go, and a wait is not', () => {
	const plain = { ...newConnection('postgres'), host: 'db', user: 'ana' };
	const before = targetOf(plain);

	// as it was written before any of these was there: the core has the same
	expect(before).toBe('["postgres","db",5432,"ana",[],"verify","","",""]');
	for (const change of [
		{ sshHost: 'bastion' },
		{ caFile: 'a.pem' },
		{ clientCert: 'a.pem' },
		{ tlsName: 'other' },
	])
		expect(targetOf({ ...plain, ...change })).not.toBe(before);
	expect(targetOf({ ...plain, color: '#fff', connectSeconds: 90 })).toBe(
		before,
	);
});

test('what cannot be missing is told', () => {
	expect(missingIn(newConnection('iris'))).toBe('database');
	expect(missingIn(newConnection('odbc'))).toBe('odbc');
	expect(missingIn(newConnection('postgres'))).toBeUndefined();
});

const states = (...given: Parameters<typeof stepsOf>) =>
	stepsOf(...given).map(({ state }) => state);

test('the steps tell how far a try is, and where it stopped', () => {
	const connection = newConnection('postgres');
	const reached = new Map([['server', 12]] as const);

	expect(states({ connection, passed: new Map() })).toStrictEqual([
		'now',
		'none',
		'none',
		'none',
	]);
	// with no encryption, that step is not one to wait for
	expect(
		states({ connection: { ...connection, tls: 'off' }, passed: reached }),
	).toStrictEqual(['done', 'skipped', 'now', 'none']);
	expect(
		states({
			connection,
			passed: reached,
			told: {
				cause: 'login',
				kind: 'connect',
				message: 'no',
				stage: 'credentials',
			},
		}),
	).toStrictEqual(['done', 'done', 'failed', 'none']);
	// one that says nothing of where stopped after the last that was told
	expect(
		states({
			connection,
			passed: reached,
			told: { kind: 'connect', message: 'no' },
		}),
	).toStrictEqual(['done', 'failed', 'none', 'none']);
	expect(
		states({
			connection,
			passed: new Map(),
			told: { connectMs: 1, latencyMs: 1, server: 'x' },
		}),
	).toStrictEqual(['done', 'done', 'done', 'done']);
});

test('how long a statement may take is of the connection, or of the settings', () => {
	const usual = { statementSeconds: 300 };

	expect(statementMs({ statementSeconds: 0 }, usual)).toBe(300_000);
	expect(statementMs({ statementSeconds: 30 }, usual)).toBe(30_000);
	expect(statementMs({ statementSeconds: -1 }, usual)).toBe(0);
	expect(statementMs({ statementSeconds: 0 }, undefined)).toBe(0);
});
