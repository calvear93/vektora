import { Terminal } from '@xterm/xterm';
import { describe, expect, test } from 'vitest';
import { createPromptReader } from './prompt.reader.ts';

const START = '\u001B]133;B\u0007';
const GREY = '\u001B[38;5;238m';

/** A terminal whose shell leaves its mark, as the one of the app does with it. */
const start = (cols = 60) => {
	const terminal = new Terminal({
		allowProposedApi: true,
		cols,
		rows: 12,
		windowsPty: { backend: 'conpty', buildNumber: 26_100 },
	});
	const reader = createPromptReader(terminal);

	terminal.parser.registerOscHandler(133, (data) => {
		if (data === 'B') reader.mark();

		return true;
	});

	return {
		reader,
		terminal,
		write: (text: string) =>
			new Promise<void>((done) => {
				terminal.write(text, done);
			}),
	};
};

describe('createPromptReader', () => {
	test('reads from the end of the prompt to the cursor', async () => {
		const { reader, write } = start();

		expect(reader.read()).toBeUndefined();
		await write(`one line\r\nC:\\> ${START}`);
		expect(reader.read()).toMatchObject({ text: '', x: 5, y: 1 });
		await write('git swi');
		expect(reader.read()).toStrictEqual({
			isForetold: false,
			isInside: false,
			text: 'git swi',
			x: 12,
			y: 1,
		});
	});

	test('reads a line longer than the screen', async () => {
		const { reader, write } = start(20);
		const line = 'echo one two three four five six';

		await write(`> ${START}${line}`);
		expect(reader.read()).toMatchObject({ text: line, y: 1 });
	});

	test('tells what the shell foretells from what is after the cursor', async () => {
		const { reader, write } = start();

		await write(`> ${START}git s${GREY}tatus\u001B[m\u001B[5D`);
		expect(reader.read()).toMatchObject({
			isForetold: true,
			isInside: false,
			text: 'git s',
		});
		await write('\u001B[2K\r> git status\u001B[5D');
		expect(reader.read()).toMatchObject({
			isForetold: false,
			isInside: true,
			text: 'git s',
		});
	});

	test('tells one prompt from the next, and nothing between them', async () => {
		const { reader, write } = start();

		await write(`> ${START}git`);
		const { turn } = reader;

		reader.drop();
		expect(reader.read()).toBeUndefined();
		await write(`\r\nout\r\n> ${START}`);
		expect(reader.read()?.text).toBe('');
		expect(reader.turn).toBe(turn + 1);
	});

	test('reads nothing once the prompt is not there, nor in a program', async () => {
		const { reader, write } = start();

		await write(`> ${START}git`);
		await write('\u001B[?1049hvim');
		expect(reader.read()).toBeUndefined();
		await write('\u001B[?1049l');
		expect(reader.read()?.text).toBe('git');
		await write('\u001B[2J\u001B[Hother');
		expect(reader.read()).toBeUndefined();
	});

	test('still reads the line once the lines over it are of another width', async () => {
		const { reader, terminal, write } = start();

		await write(`${'long '.repeat(11)}\r\nfolder\r\n>  ${START}git sta`);
		terminal.resize(30, 12);
		await write('t');
		expect(reader.read()?.text).toBe('git stat');
		terminal.resize(80, 12);
		await write('u');
		expect(reader.read()?.text).toBe('git statu');
	});
});
