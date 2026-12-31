import { describe, expect, test } from 'vitest';
import { isTrustedFolder, lineOf } from './project-tasks.model.ts';

describe('lineOf', () => {
	const task = { args: ['run', 'a b', "it's"], command: 'npm' };

	test.each([
		['C:\\Windows\\System32\\cmd.exe', `npm run "a b" "it's"`],
		['pwsh.exe', `npm run 'a b' 'it''s'`],
		['/bin/bash', String.raw`npm run 'a b' 'it'\''s'`],
	])('keeps each part whole in %s', (command, line) => {
		expect(lineOf(task, { command })).toBe(line);
	});

	test('what would be another command is only a text', () => {
		expect(
			lineOf(
				{ args: ['x; rm -rf .', '$HOME'], command: 'echo' },
				{
					command: 'bash',
				},
			),
		).toBe("echo 'x; rm -rf .' '$HOME'");
	});

	test('a path of Windows is kept for a shell that joins its letters', () => {
		const path = { args: ['a\\b'], command: 'ls' };

		expect(lineOf(path, { command: 'bash.exe' })).toBe("ls 'a\\b'");
		expect(lineOf(path, { command: 'pwsh' })).toBe('ls a\\b');
	});
});

test('a folder is trusted with the repository it is in, and not beside it', () => {
	expect(isTrustedFolder('C:\\work\\App\\web', ['c:/work/app'])).toBe(true);
	expect(isTrustedFolder('C:/work/app-two', ['C:/work/app'])).toBe(false);
	expect(isTrustedFolder('C:/work/app', [])).toBe(false);
});

test('PowerShell gets whole what it would part', () => {
	const args = ['-Dprofile.active=dev', '@scope', 'a,b', '--flag', 'a.b'];

	expect(lineOf({ args, command: 'gradle' }, { command: 'pwsh.exe' })).toBe(
		"gradle '-Dprofile.active=dev' '@scope' 'a,b' --flag a.b",
	);
});
