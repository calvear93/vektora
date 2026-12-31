import { describe, expect, test } from 'vitest';
import { shellFor, typedToRun } from './run-code.model.ts';

const BASH = { command: String.raw`C:\Git\bin\bash.exe` };
const CMD = { command: 'cmd.exe' };
const PWSH = { command: 'pwsh.exe' };

describe('typedToRun', () => {
	test('each line with its Enter', () => {
		expect(typedToRun('npm i\nnpm test\n', 'bash')).toBe(
			'npm i\rnpm test\r',
		);
		expect(typedToRun('Get-Item x', 'PowerShell')).toBe('Get-Item x\r');
	});

	test('of a session, only what was asked', () => {
		expect(typedToRun('$ ls\na.ts\n$ pwd\n/app', 'console')).toBe(
			'ls\rpwd\r',
		);
	});

	test('what is of no shell, or has keys in it, is not run', () => {
		expect(typedToRun('const a = 1', 'ts')).toBeUndefined();
		expect(typedToRun('ls', '')).toBeUndefined();
		expect(typedToRun('ls \u001B[A', 'sh')).toBeUndefined();
		expect(typedToRun(' \n', 'sh')).toBeUndefined();
	});
});

describe('shellFor', () => {
	test('the usual one when it will do, or one of its kind', () => {
		const all = [PWSH, CMD, BASH];

		expect(shellFor('bash', all, PWSH)).toBe(BASH);
		expect(shellFor('powershell', all, PWSH)).toBe(PWSH);
		expect(shellFor('shell', all, PWSH)).toBe(PWSH);
		expect(shellFor('bat', all, PWSH)).toBe(CMD);
		// with none of its kind, the usual one: it says itself what it does not take
		expect(shellFor('bash', [PWSH], PWSH)).toBe(PWSH);
	});
});
