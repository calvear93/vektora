import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createFieldEditor } from './claude-field.editor.ts';
import { type FieldCell, readField } from './claude-field.model.ts';

// each wait ends as soon as nothing else is left to do: a busy computer changes nothing
beforeEach(() => {
	vi.useFakeTimers();
	vi.setTimerTickMode('nextTimerAsync');
});
afterEach(() => {
	vi.useRealTimers();
});

const COLUMNS = 24;
const WIDE = COLUMNS - 4;

/** A line of keys of Claude: what it does with the ones that are sent to it. */
const createClaude = (
	written: string,
	{ isStuck = false, lag = 0, lost = 0 } = {},
) => {
	let text = written;
	let at = text.length;
	const sent: string[] = [];

	/** Its rows, cut as it cuts them, and where the cursor is. */
	const drawn = () => {
		const rows: string[] = [];
		let cursor = { x: 2, y: 0 };
		let start = 0;

		for (const line of text.split('\n')) {
			let rest = line;
			let from = start;

			do {
				let cut = rest.length;

				if (rest.length > WIDE) {
					const space = rest.lastIndexOf(' ', WIDE);

					cut = space > 0 ? space + 1 : WIDE;
				}
				if (at >= from && at <= from + cut)
					cursor = { x: 2 + at - from, y: rows.length };
				rows.push(rest.slice(0, cut).trimEnd());
				from += cut;
				rest = rest.slice(cut);
			} while (rest);
			start += line.length + 1;
		}

		return { cursor, rows };
	};

	const take = (keys: string) => {
		// an escape is easier to look for as a sign
		for (const [key] of keys
			.replaceAll('\u001B', '~')
			.matchAll(/~\[3~|~[O[][CD]|~\r|[^~]/gu))
			if (key.endsWith('3~'))
				text = text.slice(0, at) + text.slice(at + 1);
			else if (/^~.D$/u.test(key)) at = Math.max(at - 1, 0);
			else if (/^~.C$/u.test(key)) at = Math.min(at + 1, text.length);
			else if (key === '\u0015') {
				const start = text.lastIndexOf('\n', at - 1) + 1;
				const from = start === at ? Math.max(at - 1, 0) : start;

				text = text.slice(0, from) + text.slice(at);
				at = from;
			} else {
				const letter = key === '~\r' ? '\n' : key;

				text = text.slice(0, at) + letter + text.slice(at);
				at += letter.length;
			}
	};

	/** With a lag, the keys wait for it, and then go a few at a time. */
	let waiting = '';
	const work = () => {
		const [some] = /^(?:~\[3~|~[O[][CD]|~\r|[^~]){1,3}/u.exec(waiting) ?? [
			'',
		];

		waiting = waiting.slice(some.length);
		take(some);
		if (waiting) setTimeout(work, 12);
	};
	const send = (keys: string) => {
		sent.push(keys);
		if (isStuck) return;
		// some of the first ones are not heard
		if (lost > 0 && keys.length > 30) {
			take(keys.slice(lost * 3));
			lost = 0;

			return;
		}
		if (lag === 0) return take(keys);
		if (!waiting) setTimeout(work, lag);
		waiting += keys.replaceAll('\u001B', '~');
	};

	const cellsOf = (row: string): FieldCell[] =>
		[...row.padEnd(COLUMNS)].map((letter) => ({
			isDim: false,
			text: letter,
		}));
	const read = () => {
		const { cursor, rows } = drawn();
		const rule = '─'.repeat(COLUMNS);

		return readField({
			columns: COLUMNS,
			cursor: { x: cursor.x, y: cursor.y + 1 },
			rows: [
				rule,
				...rows.map((row, index) => (index === 0 ? '❯ ' : '  ') + row),
				rule,
			].map(cellsOf),
		});
	};

	return {
		editor: createFieldEditor({ isAppCursor: () => false, read, send }),
		read,
		sent,
		text: () => `${text.slice(0, at)}|${text.slice(at)}`,
	};
};

/** The place of a letter of what is written. */
const placeOf = (
	claude: ReturnType<typeof createClaude>,
	word: string,
	more = 0,
) => {
	const { stops } = claude.read()!;
	const index = stops
		.map(({ text }) => text)
		.join('')
		.indexOf(word);

	return stops[index + more];
};

const LONG = 'one two three four five six seven eight';

describe(createFieldEditor, () => {
	test('takes the cursor to a place, through rows that were cut', async () => {
		const claude = createClaude(LONG);

		await expect(
			claude.editor.goTo(placeOf(claude, 'two')),
		).resolves.toBeTruthy();
		expect(claude.text()).toBe('one |two three four five six seven eight');
	});

	test('erases across a cut and a break', async () => {
		const claude = createClaude(`${LONG}\nlast line`);

		await expect(
			claude.editor.erase(
				placeOf(claude, 'two'),
				placeOf(claude, 'line'),
			),
		).resolves.toBeTruthy();
		expect(claude.text()).toBe('one |line');
	});

	test('a word cut in two is erased whole', async () => {
		const claude = createClaude(`ab ${'x'.repeat(50)} cd`);

		await claude.editor.erase(placeOf(claude, 'x'), placeOf(claude, 'cd'));

		expect(claude.text()).toBe('ab |cd');
	});

	test('spaces at the end of a line are not told, and are erased all the same', async () => {
		const claude = createClaude('one   \ntwo');

		await claude.editor.erase(
			placeOf(claude, 'one'),
			placeOf(claude, 'two'),
		);

		expect(claude.text()).toBe('|two');
	});

	test('with a cursor that does not get there, nothing is erased', async () => {
		const claude = createClaude('one two', { isStuck: true });

		await expect(
			claude.editor.erase(placeOf(claude, 'one'), placeOf(claude, 'two')),
		).resolves.toBeFalsy();
		expect(claude.text()).toBe('one two|');
		expect(claude.sent.join('')).not.toContain('3~');
	});

	test('a Claude that takes long to draw loses nothing else', async () => {
		const claude = createClaude(`${LONG}\nlast line`, { lag: 400 });

		await expect(
			claude.editor.erase(
				placeOf(claude, 'two'),
				placeOf(claude, 'line'),
			),
		).resolves.toBeTruthy();
		expect(claude.text()).toBe('one |line');
	});

	test('keys that are lost are not counted as letters', async () => {
		const claude = createClaude(`${LONG}\nlast line`, { lost: 2 });

		await claude.editor.erase(
			placeOf(claude, 'two'),
			placeOf(claude, 'line'),
		);

		expect(claude.text()).toBe('one |line');
	});

	test('and it moves a text once', async () => {
		const claude = createClaude('one two three', { lag: 400 });

		await claude.editor.move(
			placeOf(claude, 'one'),
			placeOf(claude, 'two'),
			placeOf(claude, 'three', 5),
		);

		expect(claude.text().replace('|', '')).toBe('two threeone ');
	});

	test('moves a text before and after where it was', async () => {
		const back = createClaude('one two three');

		await back.editor.move(
			placeOf(back, 'three'),
			placeOf(back, 'three', 5),
			placeOf(back, 'one'),
		);

		expect(back.text()).toBe('three|one two ');

		const on = createClaude('one two three');

		await on.editor.move(
			placeOf(on, 'one'),
			placeOf(on, 'two'),
			placeOf(on, 'three', 5),
		);

		expect(on.text().replace('|', '')).toBe('two threeone ');
	});

	test('dropped on itself, it stays', async () => {
		const claude = createClaude('one two');

		await expect(
			claude.editor.move(
				placeOf(claude, 'one'),
				placeOf(claude, 'two'),
				placeOf(claude, 'ne'),
			),
		).resolves.toBeFalsy();
		expect(claude.sent).toStrictEqual([]);
	});

	test('clears all of it', async () => {
		const claude = createClaude('one\ntwo\n\nthree');

		await claude.editor.goTo(placeOf(claude, 'two'));

		await expect(claude.editor.clear()).resolves.toBeTruthy();
		expect(claude.text()).toBe('|');
	});

	test('what is typed has no key of its own', () => {
		const claude = createClaude('');

		claude.editor.type('a\u0003b\r\nc');

		expect(claude.text()).toBe('a b\nc|');
	});
});
