import { describe, expect, test } from 'vitest';
import {
	folderOfNotice,
	folderOfTitle,
	folderOfUrl,
	localFolder,
} from './cwd.model.ts';

describe('folderOfUrl', () => {
	test('reads the folder of a file URL', () => {
		expect(folderOfUrl('file://host/home/me/my%20work')).toBe(
			'/home/me/my work',
		);
	});

	test('gives a Windows drive without the slash before it', () => {
		expect(folderOfUrl('file://PC/C:/Users/me')).toBe('C:/Users/me');
	});

	test('is nothing for what is not a file URL', () => {
		expect(folderOfUrl('https://example.com/x')).toBeUndefined();
		expect(folderOfUrl('file://%')).toBeUndefined();
	});
});

describe('folderOfNotice', () => {
	test('reads the path of the sequence that tells the folder', () => {
		expect(folderOfNotice('9;C:\\Users\\me')).toBe('C:\\Users\\me');
		expect(folderOfNotice('9;"D:\\My Work"')).toBe('D:\\My Work');
	});

	test('is nothing for a notification', () => {
		expect(folderOfNotice('Build finished')).toBeUndefined();
		expect(folderOfNotice('4;1;50')).toBeUndefined();
	});
});

describe('folderOfTitle', () => {
	test('reads the folder Git Bash puts in its title', () => {
		expect(folderOfTitle('MINGW64:/d/Work/api')).toBe('D:/Work/api');
		expect(folderOfTitle('MSYS:/c')).toBe('C:/');
	});

	test('is nothing for a title that names no folder', () => {
		expect(folderOfTitle('pwsh.exe')).toBeUndefined();
		expect(folderOfTitle('MINGW64:/usr/bin')).toBeUndefined();
	});
});

describe('a folder a terminal names', () => {
	test('is not followed to another machine', () => {
		// what a program prints must not send git to a share that asks for a login
		expect(folderOfNotice('9;\\\\evil\\share\\repo')).toBeUndefined();
		expect(folderOfNotice('9;"//evil/share"')).toBeUndefined();
		expect(folderOfUrl('file://host//evil/share')).toBeUndefined();
		expect(folderOfUrl('file:////evil/share')).toBeUndefined();
		expect(localFolder('\\\\10.0.0.9\\c$')).toBeUndefined();
		// behind a device prefix, only a drive is local
		expect(localFolder('\\\\.\\UNC\\evil\\share')).toBeUndefined();
		expect(
			localFolder('\\\\.\\GLOBALROOT\\Device\\Mup\\evil\\share'),
		).toBeUndefined();
		expect(localFolder('\\\\?\\UNC\\evil\\share')).toBeUndefined();
		expect(localFolder('\\\\?\\C:\\work')).toBe('\\\\?\\C:\\work');
	});

	test('is followed on this machine, WSL included', () => {
		expect(localFolder('C:\\work\\api')).toBe('C:\\work\\api');
		expect(localFolder('/home/me')).toBe('/home/me');
		expect(folderOfNotice('9;\\\\wsl$\\Ubuntu\\home\\me')).toBe(
			'\\\\wsl$\\Ubuntu\\home\\me',
		);
		expect(folderOfUrl('file://my-pc/C:/work')).toBe('C:/work');
	});

	test('is nothing with control characters in it', () => {
		expect(localFolder('C:\\work\u0007x')).toBeUndefined();
		expect(localFolder('')).toBeUndefined();
	});
});
