import { describe, expect, test } from 'vitest';
import { type ClaudePlugin } from '../../ipc/ipc.model.ts';
import { linkChecks, linkState, shellLink } from './link-health.model.ts';

const plugin = (change: Partial<ClaudePlugin> = {}): ClaudePlugin => ({
	folder: '',
	isCurrent: true,
	isEnabled: true,
	isFound: true,
	isInstalled: true,
	isOurs: true,
	problem: '',
	version: '2.1.0',
	...change,
});

describe('the connection of Claude', () => {
	test.each([
		['ready', {}],
		['missing', { isFound: false, problem: 'not here' }],
		['absent', { isEnabled: false, isInstalled: false, isOurs: false }],
		['broken', { isEnabled: false }],
		['broken', { isOurs: false }],
		['broken', { isCurrent: false }],
		['broken', { problem: 'what?' }],
	] as const)('is %s', (state, change) => {
		expect(linkState(plugin(change), '')).toBe(state);
	});

	test('a Claude newer than the last one seen working is told apart', () => {
		expect(linkState(plugin(), '2.1.0')).toBe('ready');
		expect(linkState(plugin(), '2.0.9')).toBe('unproven');
		// it would not say its version
		expect(linkState(plugin({ version: '' }), '2.0.9')).toBe('ready');
	});

	test('what has no answer is not told as wrong', () => {
		const names = (change: Partial<ClaudePlugin>) =>
			linkChecks(plugin(change)).map(({ check, isOk }) => [check, isOk]);

		expect(names({ isFound: false })).toEqual([['found', false]]);
		expect(names({ isEnabled: false, isInstalled: false })).toEqual([
			['found', true],
			['installed', false],
		]);
		expect(names({ isInstalled: false, problem: 'what?' })).toEqual([
			['found', true],
		]);
		expect(names({ isEnabled: false })).toHaveLength(5);
	});
});

test.each([
	['silent', 'pwsh.exe', ['-NoLogo'], true, false],
	['linked', 'pwsh.exe', ['-NoLogo'], true, true],
	['linked', 'zsh', [], false, true],
	['off', 'powershell.exe', [], false, false],
	['own', 'pwsh', ['-NoExit', '-Command', 'x'], true, false],
	['own', 'pwsh', ['/File', 'x.ps1'], true, false],
	[
		'silent',
		String.raw`C:\Program Files\Git\bin\bash.exe`,
		['-l'],
		true,
		false,
	],
	['unsupported', 'cmd.exe', [], true, false],
	['elsewhere', 'wsl.exe', ['-d', 'Ubuntu'], true, false],
	['elsewhere', 'ssh', ['host'], true, false],
] as const)(
	'a shell is %s: %s %j',
	(link, command, args, isOn, tellsPrompt) => {
		expect(
			shellLink({ args: [...args], command }, { isOn, tellsPrompt }),
		).toBe(link);
	},
);
