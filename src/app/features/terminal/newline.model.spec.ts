import { describe, expect, test } from 'vitest';
import {
	ALT_ENTER,
	CONSOLE_SHIFT_ENTER,
	isNewlineKey,
	newlineKeys,
	windowsShellOf,
} from './newline.model.ts';

const key = (change: Partial<KeyboardEvent> = {}) => ({
	altKey: false,
	ctrlKey: false,
	isComposing: false,
	key: 'Enter',
	metaKey: false,
	shiftKey: true,
	...change,
});

describe('the shell a terminal runs', () => {
	test.each([
		['powershell.exe', 'powershell'],
		['C:\\Program Files\\PowerShell\\7\\pwsh.exe', 'powershell'],
		['PWSH', 'powershell'],
		['C:/Windows/System32/cmd.exe', 'cmd'],
		['wsl.exe', undefined],
		['claude', undefined],
		['mycmd.exe', undefined],
	])('%s is %s', (command, shell) => {
		expect(windowsShellOf(command)).toBe(shell);
	});
});

describe('the keys of a new line', () => {
	test('at the prompt of PowerShell, the key of the console', () => {
		expect(newlineKeys('powershell', false)).toBe(CONSOLE_SHIFT_ENTER);
	});

	test('cmd has one line: Enter, as always', () => {
		expect(newlineKeys('cmd', false)).toBe('\r');
	});

	test('what runs in a shell, and any other program, is sent Alt+Enter', () => {
		expect(newlineKeys('powershell', true)).toBe(ALT_ENTER);
		expect(newlineKeys('cmd', true)).toBe(ALT_ENTER);
		expect(newlineKeys(undefined, false)).toBe(ALT_ENTER);
	});
});

describe('the key that asks for it', () => {
	test('is Enter with Shift and nothing else', () => {
		expect(isNewlineKey(key())).toBe(true);
		expect(isNewlineKey(key({ shiftKey: false }))).toBe(false);
		expect(isNewlineKey(key({ ctrlKey: true }))).toBe(false);
		expect(isNewlineKey(key({ altKey: true }))).toBe(false);
		expect(isNewlineKey(key({ metaKey: true }))).toBe(false);
		expect(isNewlineKey(key({ key: 'a' }))).toBe(false);
	});

	test('is not the one that ends the composing of a character', () => {
		expect(isNewlineKey(key({ isComposing: true }))).toBe(false);
	});
});
