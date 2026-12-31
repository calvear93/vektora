import { Terminal } from '@xterm/xterm';
import { describe, expect, test } from 'vitest';
import { createPromptReader } from '../complete/prompt.reader.ts';
import { createCommandReader } from './commands.reader.ts';

const PROMPT = '$ \u001B]133;B\u0007';
const END = (code: number) => `\u001B]133;D;${code}\u0007`;

const start = (cols = 20, scrollback = 100) => {
	const terminal = new Terminal({
		allowProposedApi: true,
		cols,
		rows: 8,
		scrollback,
	});
	const prompt = createPromptReader(terminal);
	const commands = createCommandReader(terminal);

	terminal.parser.registerOscHandler(133, (data) => {
		if (data.startsWith('D')) commands.ended(Number(data.split(';')[1]));
		if (data === 'B') {
			commands.prompted();
			prompt.mark();
		}

		return true;
	});

	const write = (text: string) =>
		new Promise<void>((done) => {
			terminal.write(text, done);
		});

	return {
		commands,
		terminal,
		write,
		/** Runs a line, as a shell does: it is echoed, sent, and what it says comes. */
		run: async (line: string, said: string, code?: number) => {
			await write(line);
			commands.began(prompt.read()!);
			prompt.drop();
			await write(
				`\r\n${said}${code === undefined ? '' : END(code)}${PROMPT}`,
			);
		},
		given: async (line: string, said: string) => {
			commands.began(prompt.read()!, line);
			prompt.drop();
			await write(`${line}\r\n${said}${END(0)}${PROMPT}`);
		},
	};
};

describe('createCommandReader', () => {
	test('each row is of the command that wrote it', async () => {
		const { commands, run, write } = start();

		await write(PROMPT);
		await run('one', 'a\r\nb\r\n', 0);
		await run('two', 'c\r\n', 3);

		expect(commands.at(0)).toMatchObject({
			code: 0,
			command: 'one',
			first: 0,
			last: 2,
			wrote: 1,
		});
		expect(commands.at(2)).toMatchObject({ command: 'one' });
		expect(commands.at(4)).toMatchObject({
			code: 3,
			command: 'two',
			first: 3,
			last: 4,
		});
		// the prompt that waits is of none
		expect(commands.at(5)).toBeUndefined();
	});

	test('a shell that only marks its prompt, with the blank line it leaves', async () => {
		const { commands, run, write } = start();

		await write(PROMPT);
		await run('dir', 'a\r\n\r\n');
		expect(commands.at(1)).toMatchObject({ command: 'dir', last: 1 });
		expect(commands.at(1)?.code).toBeUndefined();
		expect(commands.at(2)).toBeUndefined();
	});

	test('what ends with no new line, and what writes nothing', async () => {
		const { commands, run, write } = start();

		await write(PROMPT);
		await run('printf', 'abc', 0);
		expect(commands.at(1)).toMatchObject({ last: 1, wrote: 1 });

		await write('\r\n');
	});

	test('a long line is one, and what it wrote begins after all of it', async () => {
		const { commands, given, run, write } = start();
		const line = `echo ${'x'.repeat(30)}`;

		await write(PROMPT);
		await run(line, 'said\r\n', 0);
		expect(commands.at(0)).toMatchObject({
			command: line,
			wrote: 2,
			last: 2,
		});
		await given(line, 'said\r\n');
		expect(commands.at(3)).toMatchObject({
			command: line,
			wrote: 5,
			last: 5,
		});
	});

	test('a line that was broken on purpose has no command to run again', async () => {
		const { commands, run, write } = start();

		await write(PROMPT);
		await run('for x\r\n>> done', 'said\r\n', 0);
		expect(commands.at(0)).toMatchObject({ first: 0, wrote: 2, last: 2 });
		expect(commands.at(0)?.command).toBeUndefined();
	});

	test('one written with the cursor half way is taken whole', async () => {
		const { commands, run, write } = start();

		await write(PROMPT);
		await run('abcdef\u001B[3D', '', 0);
		expect(commands.at(0)?.command).toBe('abcdef');
	});

	test('what the shell foretells is not of the line, nor its rows', async () => {
		const { commands, run, write } = start();

		await write(PROMPT);
		// it is drawn after the cursor, and erased when the line is sent
		await run(
			`dir\u001B[90m${' more'.repeat(6)}\u001B[m\u001B[1A\u001B[6G`,
			'\u001B[Jsaid\r\n',
			0,
		);
		expect(commands.at(1)).toMatchObject({
			command: 'dir',
			first: 0,
			last: 1,
			wrote: 1,
		});
	});

	test('in a narrower window, what it wrote begins after all of the line', async () => {
		const { commands, run, terminal, write } = start(20);

		await write(PROMPT);
		await run('a longer line', 'said\r\n', 0);
		terminal.resize(10, 8);
		expect(commands.at(0)).toMatchObject({ first: 0, wrote: 2, last: 2 });
	});

	test('what went out of the history, or was erased, is of none', async () => {
		const { commands, run, terminal, write } = start(20, 5);

		await write(PROMPT);
		await run('one', 'a\r\n', 0);
		await run('two', 'b\r\n'.repeat(40), 0);
		expect(commands.at(0)).toMatchObject({ command: 'two', first: 0 });

		commands.forget();
		expect(commands.at(0)).toBeUndefined();
		terminal.dispose();
	});
});
