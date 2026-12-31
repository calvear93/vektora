import { describe, expect, test } from 'vitest';
import { type ShellRuntime } from '../../ipc/ipc.model.ts';
import {
	isOtherNode,
	meetsVersion,
	runsHere,
	shortVersion,
	tellsChanges,
} from './runtime.model.ts';

const node = (version: string | null, asked?: string) =>
	({
		asked: asked ? { file: '.nvmrc', text: asked } : null,
		programs: [{ kind: 'node', path: '/bin/node', version }],
	}) satisfies Partial<ShellRuntime>;
const launch = (command: string) => ({ args: [], command });

describe('the version a project asks for', () => {
	test.each([
		['22', '22.11.0', true],
		['v22.11', '22.11.0', true],
		['22.11.0', '22.11.0', true],
		['22.x', '22.4.1', true],
		['22.*', '22.4.1', true],
		['22.11.0', '22.11.0-nightly2024', true],
		['20', '22.11.0', false],
		['2', '22.11.0', false],
		['22.1', '22.11.0', false],
		['v22.12.0', '22.11.0', false],
	])('%s with %s', (asked, version, isMet) => {
		expect(meetsVersion(asked, version)).toBe(isMet);
	});

	test.each([
		'lts/*',
		'lts/iron',
		'node',
		'stable',
		'>=20',
		'^22',
		'20 || 22',
	])('%s is not compared', (asked) => {
		expect(meetsVersion(asked, '22.11.0')).toBeUndefined();
	});

	test('it is told only when both are known', () => {
		expect(isOtherNode(node('20.9.0', '22'))).toBe(true);
		expect(isOtherNode(node('22.9.0', '22'))).toBe(false);
		expect(isOtherNode(node('22.9.0'))).toBe(false);
		expect(isOtherNode(node(null, '22'))).toBe(false);
		expect(isOtherNode(node('22.9.0', 'lts/*'))).toBe(false);
		expect(isOtherNode({ ...node(null, '22'), programs: [] })).toBe(false);
	});
});

test('the bar has the first two numbers', () => {
	expect(shortVersion('22.11.0')).toBe('22.11');
	expect(shortVersion('9')).toBe('9');
});

describe('what a terminal lets know', () => {
	test('nothing of one that runs somewhere else', () => {
		expect(runsHere(launch('wsl.exe'))).toBe(false);
		expect(runsHere({ args: ['-d', 'Ubuntu'], command: 'wsl' })).toBe(
			false,
		);
		expect(runsHere(launch('ssh'))).toBe(false);
		expect(runsHere(launch('pwsh.exe'))).toBe(true);
		expect(runsHere(launch('C:/tools/own.exe'))).toBe(true);
	});

	test('the shells of Windows tell what they change', () => {
		const now = { isInitial: false };

		expect(tellsChanges(launch('pwsh.exe'), now)).toBe(true);
		expect(tellsChanges(launch('cmd.exe'), now)).toBe(true);
		expect(
			tellsChanges(launch('C:/Program Files/Git/bin/bash.exe'), now),
		).toBe(false);
		expect(tellsChanges(launch('pwsh'), { isInitial: true })).toBe(false);
	});
});
