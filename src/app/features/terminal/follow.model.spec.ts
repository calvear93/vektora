import { describe, expect, test } from 'vitest';
import { Terminal } from '@xterm/xterm';
import { type Away, createFollow, movesHistory } from './follow.model.ts';

/** A real terminal with no page, and what keeps it at its end. */
const followed = () => {
	const terminal = new Terminal({
		allowProposedApi: true,
		cols: 40,
		rows: 10,
		scrollback: 500,
	});
	const said: Away[] = [];
	let clock = 1000;
	const isAtEnd = () =>
		terminal.buffer.active.viewportY >= terminal.buffer.active.baseY;
	const follow = createFollow(
		{
			isAtEnd,
			isScrolling: () => terminal.buffer.active.type === 'normal',
			toEnd: () => terminal.scrollToBottom(),
		},
		(away) => said.push(away),
		() => clock,
	);

	terminal.onScroll(follow.settle);

	const write = (text: string) =>
		new Promise<void>((resolve) => {
			terminal.write(text, () => {
				follow.wrote();
				resolve();
			});
		});

	return {
		follow,
		isAtEnd,
		said,
		terminal,
		write,
		later: () => {
			clock += 1000;
		},
		wheel: (lines: number) => {
			follow.touch();
			terminal.scrollLines(lines);
		},
	};
};

const lines = (count: number) =>
	Array.from({ length: count }, (_, index) => `line ${index}\r\n`).join('');

describe('a terminal kept at its end', () => {
	test('it stays where the person left it, and tells what they miss', async () => {
		const one = followed();

		await one.write(lines(60));
		expect(one.isAtEnd()).toBe(true);

		one.wheel(-20);
		one.later();
		const { viewportY } = one.terminal.buffer.active;

		await one.write(lines(5));

		expect(one.terminal.buffer.active.viewportY).toBe(viewportY);
		expect(one.said).toEqual([
			{ hasNews: false, isAway: true },
			{ hasNews: true, isAway: true },
		]);

		one.follow.follow();
		expect(one.isAtEnd()).toBe(true);
		expect(one.said.at(-1)).toEqual({ hasNews: false, isAway: false });

		await one.write(lines(5));
		expect(one.isAtEnd()).toBe(true);
	});

	test('coming down to the last line follows it again', async () => {
		const one = followed();

		await one.write(lines(60));
		one.wheel(-20);
		one.wheel(20);
		one.later();
		await one.write(lines(30));

		expect(one.isAtEnd()).toBe(true);
		expect(one.follow.isFollowing).toBe(true);
	});

	test('a history that is erased and printed again does not leave it at the top', async () => {
		const one = followed();

		await one.write(lines(60));
		one.wheel(-5);
		one.later();
		// what a program does to draw everything again
		await one.write('\u001B[2J\u001B[3J\u001B[H');
		await one.write(lines(100));

		expect(one.isAtEnd()).toBe(true);
	});

	test('erased and printed again in one go, it is told to follow', async () => {
		const one = followed();

		one.terminal.parser.registerCsiHandler({ final: 'J' }, ([what]) => {
			if (what === 3) one.follow.follow();

			return false;
		});
		await one.write(lines(60));
		one.wheel(-5);
		one.later();
		await one.write(`\u001B[2J\u001B[3J\u001B[H${lines(100)}`);

		expect(one.isAtEnd()).toBe(true);
	});

	test('moved by nobody, it goes back; and it does not try for ever', () => {
		let tries = 0;
		const follow = createFollow({
			isAtEnd: () => false,
			isScrolling: () => true,
			toEnd: () => {
				tries += 1;
			},
		});

		for (let index = 0; index < 20; index += 1) follow.settle();
		expect(tries).toBe(4);

		follow.retry();
		expect(tries).toBe(5);
	});

	test('a program with the whole screen has nothing over it', async () => {
		const one = followed();

		await one.write(lines(60));
		one.wheel(-5);
		one.later();
		await one.write('\u001B[?1049h');
		expect(one.said.at(-1)?.isAway).toBe(false);

		await one.write('\u001B[?1049l');
		expect(one.said.at(-1)?.isAway).toBe(true);
	});

	test('the keys that move it have Shift', () => {
		const key = (name: string, shiftKey: boolean) =>
			movesHistory(new KeyboardEvent('keydown', { key: name, shiftKey }));

		expect(key('PageUp', true)).toBe(true);
		expect(key('PageUp', false)).toBe(false);
		expect(key('a', true)).toBe(false);
	});
});
