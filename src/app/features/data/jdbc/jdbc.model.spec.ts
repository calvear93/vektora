import { expect, test } from 'vitest';
import { type DbError, type JdbcConfig } from '../../../ipc/ipc.model.ts';
import {
	connectionOf,
	missingIn,
	partsOf,
} from '../connection/connection.model.ts';
import { factsOf, remediesOf } from '../connection/outcome.model.ts';
import { addressOf, newConnection, targetOf } from '../engines.ts';
import {
	isArtifact,
	isByJdbc,
	isSourceUrl,
	withDriver,
	withEngine,
} from './jdbc.model.ts';

const config: JdbcConfig = {
	drivers: {},
	engines: ['iris'],
	java: '',
	memoryMegabytes: 256,
	sources: [],
};
const lack = (code: string): DbError => ({
	cause: 'driver',
	code,
	kind: 'connect',
	message: 'no',
});

test('a connection goes the native way unless it or the settings say other', () => {
	const native = newConnection('postgres');

	expect(isByJdbc(config, native)).toBe(false);
	expect(isByJdbc(config, { ...native, driver: 'jdbc' })).toBe(true);
	expect(isByJdbc(config, newConnection('iris'))).toBe(true);
	expect(
		isByJdbc(config, { ...newConnection('iris'), driver: 'native' }),
	).toBe(false);
	expect(isByJdbc(undefined, newConnection('jdbc'))).toBe(true);
	expect(
		isByJdbc(config, { ...newConnection('redis'), driver: 'jdbc' }),
	).toBe(false);
});

test('what is said of a driver is kept, and nothing is kept of one with nothing', () => {
	const said = withDriver(config, 'h2', { version: '2.4' });

	expect(said.drivers.h2?.version).toBe('2.4');
	expect(withDriver(said, 'h2', { version: '' }).drivers).toStrictEqual({});
	expect(withEngine(config, 'mysql', true).engines).toStrictEqual([
		'mysql',
		'iris',
	]);
	expect(withEngine(config, 'iris', false).engines).toStrictEqual([]);
});

test('a driver is only brought by a whole name, from a way that is protected', () => {
	expect(isArtifact('com.ibm.db2:jcc')).toBe(true);
	for (const wrong of ['jcc', 'a:../b', 'a/b:c', 'a..b:c', 'a:b:c'])
		expect(isArtifact(wrong), wrong).toBe(false);
	expect(isSourceUrl('https://nexus.test/maven')).toBe(true);
	expect(isSourceUrl('http://nexus.test/maven')).toBe(false);
});

test('a connection by JDBC keeps what is of its driver, and the native one does not', () => {
	const given = {
		...newConnection('postgres'),
		driver: 'jdbc',
		jdbcFrom: '42.7.4',
		jdbcProperties: 'a=b',
		jdbcUrl: 'jdbc:x:y',
	};

	expect(connectionOf(given)).toMatchObject({
		driver: 'jdbc',
		jdbcFrom: '42.7.4',
		jdbcProperties: 'a=b',
		jdbcUrl: '',
	});
	expect(connectionOf({ ...given, driver: 'native' })).toMatchObject({
		jdbcFrom: '',
		jdbcProperties: '',
	});
	expect(partsOf(given)).toContain('driver');
	expect(partsOf(newConnection('redis'))).not.toContain('driver');
});

test('an engine that only goes by JDBC needs its driver and its address', () => {
	const given = newConnection('jdbc');

	expect(partsOf(given)).toStrictEqual(['general', 'driver', 'options']);
	expect(missingIn(given)).toBe('jdbcDriver');
	expect(missingIn({ ...given, jdbcDriver: 'oracle' })).toBe('jdbcUrl');
	expect(
		addressOf({ ...given, jdbcUrl: 'jdbc:snowflake://a.test/?user=ana' }),
	).toBe('jdbc:snowflake://a.test/');
});

test('IRIS is at another port by its driver, and the password goes with it', () => {
	const native = { ...newConnection('iris'), host: 'iris', user: 'ana' };
	const jdbc = { ...native, driver: 'jdbc' };

	expect(factsOf(native, 30).port).toBe(52_773);
	expect(factsOf(native, 30, true).port).toBe(1972);
	expect(targetOf(jdbc)).not.toBe(targetOf(native));
	// the core has the same
	expect(
		targetOf({
			...newConnection('jdbc'),
			jdbcDriver: 'oracle',
			jdbcProperties: 'a=b',
			jdbcUrl: 'jdbc:oracle:x',
		}),
	).toBe(
		'["jdbc","localhost",0,"",[],"verify","","","",["jdbc","oracle"],["address","jdbc:oracle:x"],["properties","a=b"]]',
	);
});

test('what a driver lacks says what to do, and never goes the other way by itself', () => {
	const connection = newConnection('postgres');

	expect(remediesOf(lack('jdbcMissing'), connection, true)).toStrictEqual([
		'download',
		'native',
	]);
	expect(remediesOf(lack('jdbcTrust'), connection, true)[0]).toBe('trust');
	expect(remediesOf(lack('jdbcJava'), connection, true)[0]).toBe('java');
	// one of only one way has no other to be offered
	expect(
		remediesOf(lack('jdbcMissing'), newConnection('jdbc'), true),
	).toStrictEqual(['download']);
	expect(
		remediesOf(lack('IM002'), newConnection('odbc'), false),
	).toStrictEqual(['odbc']);
});
