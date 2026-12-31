import { describe, expect, test } from 'vitest';
import { programOf } from './profile-icon.model.ts';

const of = (command: string, ...args: string[]) => programOf({ args, command });

describe('the program of a profile', () => {
	test.each([
		['pwsh.exe', 'pwsh'],
		['C:\\Program Files\\PowerShell\\7\\PWSH.EXE', 'pwsh'],
		['powershell.exe', 'powershell'],
		['cmd.exe', 'cmd'],
		['C:\\Program Files\\Git\\bin\\bash.exe', 'git-bash'],
		['/usr/bin/bash', 'bash'],
		['zsh', 'zsh'],
		['fish', 'fish'],
		['nu.exe', 'nu'],
		['python3.12', 'python'],
		['py', 'python'],
		['node', 'node'],
		['ssh', 'ssh'],
		['ubuntu2204.exe', 'ubuntu'],
	])('%s is %s', (command, program) => {
		expect(of(command)).toBe(program);
	});

	test('WSL is told by the distribution it opens', () => {
		expect(of('wsl.exe')).toBe('wsl');
		expect(of('wsl.exe', '-d', 'Ubuntu-24.04')).toBe('ubuntu');
		expect(of('wsl', '--distribution', 'Debian')).toBe('debian');
		expect(of('wsl', '-d', 'Arch')).toBe('wsl');
		expect(of('wsl', '-d')).toBe('wsl');
	});

	test('a program that only looks like one is not taken for it', () => {
		expect(of('nuget.exe')).toBeUndefined();
		expect(of('C:\\tools\\python\\other.exe')).toBeUndefined();
		expect(of('')).toBeUndefined();
	});
});
