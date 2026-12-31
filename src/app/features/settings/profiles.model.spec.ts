import { describe, expect, test } from 'vitest';
import { createBrowserConfig } from '../../ipc/ipc.browser.ts';
import { type ShellProfile } from '../../ipc/ipc.model.ts';
import {
	formatEnv,
	orderProfiles,
	parseArgs,
	parseEnv,
	profileId,
	profileOfPane,
	saveProfile,
} from './profiles.model.ts';

const profile = (id: string, label = id): ShellProfile => ({
	id,
	args: [],
	color: '',
	command: id,
	cwd: '',
	disabled: false,
	env: {},
	icon: '',
	label,
});

describe('shell profiles', () => {
	test('another order leaves new terminals opening with the same profile', () => {
		const config = {
			shellOrder: [],
			shells: [profile('pwsh'), profile('cmd'), profile('wsl')],
			terminal: { ...createBrowserConfig().terminal, defaultShell: '' },
		};
		const ordered = orderProfiles(config, ['wsl', 'pwsh', 'cmd'], 'pwsh');

		expect(ordered.shells.map(({ id }) => id)).toStrictEqual([
			'wsl',
			'pwsh',
			'cmd',
		]);
		expect(ordered.shellOrder).toStrictEqual(['wsl', 'pwsh', 'cmd']);
		expect(ordered.terminal.defaultShell).toBe('pwsh');
	});

	test('arguments are one per line, spaces kept inside them', () => {
		expect(
			parseArgs(' -NoLogo \n\n-Command\nGet-Date -Format o\n'),
		).toStrictEqual(['-NoLogo', '-Command', 'Get-Date -Format o']);
	});

	test('the environment reads NAME=value and skips what is not', () => {
		const env = parseEnv(
			'A=1\n B = two words \nURL=http://x?a=b\nnoequals\n=novalue',
		);

		expect(env).toStrictEqual({
			A: '1',
			B: 'two words',
			URL: 'http://x?a=b',
		});
		expect(parseEnv(formatEnv(env))).toStrictEqual(env);
	});

	test('a new id comes from the name and is not taken', () => {
		expect(profileId('Ubuntu 24.04 (WSL)', [])).toBe('ubuntu-24-04-wsl');
		expect(profileId('Pwsh', ['pwsh', 'pwsh-2'])).toBe('pwsh-3');
		expect(profileId('Producción', [])).toBe('produccion');
		expect(profileId('***', [])).toBe('profile');
	});

	test('saving changes a profile in place or adds it', () => {
		const profiles = [profile('a'), profile('b')];

		expect(
			saveProfile(profiles, profile('a', 'A!')).map(({ label }) => label),
		).toStrictEqual(['A!', 'b']);
		expect(
			saveProfile(profiles, profile('c')).map(({ id }) => id),
		).toStrictEqual(['a', 'b', 'c']);
	});

	test('a terminal is saved with where it is and the look of its tab', () => {
		const shells = [
			{
				...profile('pwsh', 'PowerShell'),
				args: ['-NoLogo'],
				color: 'blue',
			},
		];
		const saved = profileOfPane(
			{ color: 'green', icon: 'globe', name: 'API' },
			{
				profileId: 'pwsh',
				cwd: 'D:/work/api',
				launch: { args: [], command: 'pwsh.exe', cwd: 'C:/Users/me' },
				title: 'PowerShell',
			},
			shells,
		);

		// a new profile, whatever the one it was opened from
		expect(saved).toStrictEqual({
			...profile('', 'API'),
			args: ['-NoLogo'],
			color: 'green',
			command: 'pwsh',
			cwd: 'D:/work/api',
			icon: 'globe',
		});
	});

	test('a terminal whose profile is gone is saved with what it runs', () => {
		const saved = profileOfPane(
			{},
			{
				profileId: 'gone',
				title: 'bash',
				launch: {
					args: ['-l'],
					command: 'bash',
					cwd: '/home/me',
					env: { TERM: 'xterm' },
				},
			},
			[profile('pwsh')],
		);

		expect(saved).toStrictEqual({
			...profile('', 'bash'),
			args: ['-l'],
			command: 'bash',
			cwd: '/home/me',
			env: { TERM: 'xterm' },
		});
	});
});
