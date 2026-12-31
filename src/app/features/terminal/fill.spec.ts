import { Terminal } from '@xterm/xterm';
import { describe, expect, test } from 'vitest';
import { emptyFill } from './fill.ts';

const GROUND = '\u001B[48;5;52m';
const PLAIN = '\u001B[0m';

const terminalWith = async (text: string) => {
	const terminal = new Terminal({
		allowProposedApi: true,
		cols: 40,
		rows: 12,
	});

	await new Promise<void>((done) => {
		terminal.write(text, done);
	});

	return terminal;
};
const rowsOf = (terminal: Terminal) => {
	const { active } = terminal.buffer;

	return Array.from({ length: active.length }, (_, at) =>
		active.getLine(at)!.translateToString(true),
	).filter(Boolean);
};
const narrow = (terminal: Terminal, columns: number) => {
	emptyFill(terminal, columns);
	terminal.resize(columns, terminal.rows);
};

describe('a terminal that narrows', () => {
	test('keeps the ground of a line in its row', async () => {
		const line = (text: string) =>
			`     ${GROUND}${text.padEnd(35)}${PLAIN}\r\n`;
		const terminal = await terminalWith(
			`${line('5 - one')}${line('6 - two')}`,
		);

		narrow(terminal, 38);

		const { active } = terminal.buffer;

		expect(rowsOf(terminal).map((row) => row.trim())).toStrictEqual([
			'5 - one',
			'6 - two',
		]);
		expect(active.getLine(1)!.isWrapped).toBe(false);
		// up to the edge
		expect(active.getLine(0)!.getCell(37)!.getBgColor()).toBe(52);
	});

	test('keeps a rule in one row, with the name it may carry', async () => {
		const terminal = await terminalWith(
			`${'─'.repeat(40)}\r\n─── a name ${'─'.repeat(29)}\r\n`,
		);

		narrow(terminal, 30);

		expect(rowsOf(terminal)).toStrictEqual([
			'─'.repeat(30),
			`─── a name ${'─'.repeat(19)}`,
		]);
	});

	test('wraps what says something, whole', async () => {
		const text = 'abcdefghij'.repeat(4);
		const terminal = await terminalWith(`${text}\r\nlast`);

		narrow(terminal, 30);

		expect(rowsOf(terminal)).toStrictEqual([
			text.slice(0, 30),
			text.slice(30),
			'last',
		]);
	});

	test('leaves a line that goes on in another row as it is', async () => {
		const text = `${'a'.repeat(35)}     ${'b'.repeat(10)}`;
		const terminal = await terminalWith(`${text}\r\nlast`);

		narrow(terminal, 30);

		expect(rowsOf(terminal).slice(0, 2).join('')).toBe(text);
	});

	test('does nothing when it does not narrow, or cannot be reached into', () => {
		expect(() => {
			emptyFill({ cols: 40 } as Terminal, 30);
		}).not.toThrow();
	});
});
