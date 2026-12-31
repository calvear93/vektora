import { describe, expect, test } from 'vitest';
import {
	commandAlert,
	cursorStyleOf,
	LONG_COMMAND,
	longCommandOf,
	noticeOf,
} from './terminal-alert.model.ts';

describe('terminal alerts', () => {
	test('a notice of a program asks for the person, with what it said', () => {
		expect(noticeOf(9, 'Claude needs your input')).toStrictEqual({
			kind: 'waiting',
			message: 'Claude needs your input',
		});
		expect(noticeOf(777, 'notify;Build;all  green\u0007')).toStrictEqual({
			kind: 'waiting',
			message: 'all green',
		});
		expect(noticeOf(99, 'i=1:d=0;Done')).toStrictEqual({
			kind: 'waiting',
			message: 'Done',
		});
	});

	test('a folder or a progress told the same way is not a notice', () => {
		expect(noticeOf(9, '9;C:\\work')).toBeUndefined();
		expect(noticeOf(9, '4;1;50')).toBeUndefined();
		expect(noticeOf(777, 'precmd;x')).toBeUndefined();
		expect(noticeOf(7, 'file:///x')).toBeUndefined();
	});

	test('a long command that ends is news: done, or failed', () => {
		expect(commandAlert('D;0', LONG_COMMAND)).toStrictEqual({
			kind: 'done',
		});
		expect(commandAlert('D', LONG_COMMAND + 1)).toStrictEqual({
			kind: 'done',
		});
		expect(commandAlert('D;2', LONG_COMMAND * 3)).toStrictEqual({
			kind: 'error',
		});
	});

	test('a short command, or a prompt nobody asked for, is not', () => {
		expect(commandAlert('D;1', LONG_COMMAND - 1)).toBeUndefined();
		expect(commandAlert('D;0', undefined)).toBeUndefined();
		expect(commandAlert('A', LONG_COMMAND)).toBeUndefined();
	});

	test('a command is long from what the settings say', () => {
		expect(longCommandOf(30)).toBe(30_000);
		expect(longCommandOf(0)).toBe(1000);
		expect(longCommandOf(99_999)).toBe(3_600_000);
		expect(longCommandOf(undefined)).toBe(LONG_COMMAND);
		expect(longCommandOf(Number.NaN)).toBe(LONG_COMMAND);
		// what took less than they asked is no news; what took as long is
		expect(commandAlert('D;0', 20_000, longCommandOf(30))).toBeUndefined();
		expect(commandAlert('D;0', 30_000, longCommandOf(30))).toStrictEqual({
			kind: 'done',
		});
	});

	test('the cursor is a block unless the settings name another shape', () => {
		expect(cursorStyleOf('bar')).toBe('bar');
		expect(cursorStyleOf('underline')).toBe('underline');
		expect(cursorStyleOf('circle')).toBe('block');
		expect(cursorStyleOf(undefined)).toBe('block');
	});
});
