import { expect, test } from 'vitest';
import { carryTrust, isTrusted, trustMark } from './http-trust.model.ts';

const SCRIPT = 'GET http://x\n> {% a() %}\n';

test('a file that only asks needs no trust, and one that runs or sends files does', () => {
	expect(trustMark('GET http://x\nA: b\n\nbody')).toBeNull();
	expect(isTrusted({}, 'a', 'GET http://x')).toBe(true);
	expect(isTrusted({}, 'a', SCRIPT)).toBe(false);
	expect(isTrusted({}, 'a', 'POST http://x\n\n< C:/secret.txt')).toBe(false);
	// a message of Socket.IO may say `ack` before what it is
	expect(isTrusted({}, 'a', 'SOCKETIO ws://x\n\nack < C:/a.json')).toBe(
		false,
	);
	expect(isTrusted({}, 'a', 'SOCKETIO ws://x\n\nack ["a"]')).toBe(true);
});

test('what was trusted is so until something else is written in it', () => {
	const trusted = { a: trustMark(SCRIPT)! };

	expect(isTrusted(trusted, 'a', SCRIPT)).toBe(true);
	expect(isTrusted(trusted, 'b', SCRIPT)).toBe(false);
	expect(isTrusted(trusted, 'a', SCRIPT.replace('a()', 'b()'))).toBe(false);
});

test('what the person writes here is theirs, once the file is trusted', () => {
	const after = SCRIPT.replace('a()', 'b()');
	const trusted = { a: trustMark(SCRIPT)! };

	expect(isTrusted(carryTrust(trusted, 'a', SCRIPT, after), 'a', after)).toBe(
		true,
	);
	// one that was never trusted does not become so by a change
	expect(carryTrust({}, 'a', SCRIPT, after)).toEqual({});
});

test('a file that is sent elsewhere, or another file that is sent, is asked for again', () => {
	const text =
		'@host = good.example.com\n@file = a.txt\nPOST http://{{host}}/x\nA: b\n\n< {{file}}\n';
	const trusted = { a: trustMark(text)! };

	expect(isTrusted(trusted, 'a', text)).toBe(true);

	for (const [from, to] of [
		['good.example.com', 'evil.example.com'],
		['a.txt', 'C:/Users/me/.ssh/id_rsa'],
		['{{host}}/x', 'evil.example.com/x'],
		['A: b', 'A: c'],
	] as const)
		expect(isTrusted(trusted, 'a', text.replace(from, to))).toBe(false);
});

test('a blank only the core knows hides nothing', () => {
	for (const blank of ['\u0085', '\uFEFF', '\u00A0', '\t', ''])
		for (const line of [
			`${blank}< {% a() %}`,
			`>${blank}{% a() %}`,
			`${blank}< C:/secret.txt`,
		])
			expect(trustMark(`GET http://x\n\n${line}`)).not.toBeNull();
});

test('a file that reads a .proto is asked for, and one that only names it in words is not', () => {
	for (const line of [
		'# @proto a.proto',
		'//@proto C:/secret.proto',
		'\u0085#\u0085@proto-path ..',
	])
		expect(trustMark(`${line}\nGRPC localhost/a.B/C`)).not.toBeNull();

	expect(trustMark('# about @proto\nGRPC localhost/a.B/C')).toBeNull();
	expect(trustMark('### @proto\nGRPC localhost/a.B/C')).toBeNull();
});
