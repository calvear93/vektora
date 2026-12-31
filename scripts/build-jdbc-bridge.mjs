#!/usr/bin/env node
/**
 * Builds the jar that speaks with the JDBC drivers (src-tauri/jdbc/Bridge.java) and leaves
 * it beside its source, where the core takes it from: only who changes it needs a JDK (11
 * to 21), and not who builds the app. A test of the core tells when it was not built again.
 *
 *   JAVA_HOME=<a JDK> node scripts/build-jdbc-bridge.mjs
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const folder = fileURLToPath(new URL('../src-tauri/jdbc/', import.meta.url));
const home = process.env.JAVA_HOME;
const tool = (name) => (home ? join(home, 'bin', name) : name);
const source = join(folder, 'Bridge.java');
const classes = mkdtempSync(join(tmpdir(), 'vektora-bridge-'));

try {
	execFileSync(
		tool('javac'),
		// the oldest Java there still is around the databases
		['--release', '8', '-Xlint:-options', '-g:none', '-encoding', 'UTF-8', '-d', classes, source],
		{ stdio: 'inherit' },
	);
	execFileSync(
		tool('jar'),
		[
			'--create',
			'--file',
			join(folder, 'bridge.jar'),
			// the same source gives the same file
			'--date',
			'2026-01-01T00:00:00Z',
			'--main-class',
			'Bridge',
			...readdirSync(classes)
				.toSorted()
				.flatMap((name) => ['-C', classes, name]),
		],
		{ stdio: 'inherit' },
	);
} finally {
	rmSync(classes, { force: true, recursive: true });
}

const text = readFileSync(source, 'utf8').replaceAll('\r\n', '\n');

writeFileSync(
	join(folder, 'bridge.source'),
	`${createHash('sha256').update(text).digest('hex')}\n`,
);
console.log('src-tauri/jdbc/bridge.jar');
