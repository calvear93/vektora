import { type ILink, Terminal } from '@xterm/xterm';
import { describe, expect, test, vi } from 'vitest';
import { createPathLinks } from './path-links.ts';

const start = async (text: string, cols = 40) => {
	const terminal = new Terminal({ allowProposedApi: true, cols, rows: 6 });
	const ask = vi.fn((words: string[]) =>
		Promise.resolve(
			words.map((word) =>
				word.includes('gone')
					? null
					: { isDir: false, path: `/app/${word}` },
			),
		),
	);
	const open = vi.fn();
	const over = vi.fn();
	const links = createPathLinks(terminal, {
		ask,
		isOn: () => true,
		open,
		opens: ({ ctrlKey }) => ctrlKey,
		over,
	});

	await new Promise<void>((done) => {
		terminal.write(text, done);
	});

	return {
		ask,
		open,
		over,
		at: (y: number) =>
			new Promise<ILink[]>((done) => {
				links.provideLinks(y, (found) => done(found ?? []));
			}),
	};
};
const press = (keys: Partial<MouseEvent>) => keys as MouseEvent;

describe('createPathLinks', () => {
	test('only what is there is a link, and it is asked for once', async () => {
		const { ask, at } = await start('src/a.ts:3 src/gone.ts src/a.ts');
		const found = await at(1);

		expect(found.map(({ range, text }) => [text, range])).toEqual([
			['src/a.ts:3', { end: { x: 10, y: 1 }, start: { x: 1, y: 1 } }],
			['src/a.ts', { end: { x: 31, y: 1 }, start: { x: 24, y: 1 } }],
		]);
		await at(1);
		expect(ask.mock.calls).toEqual([[['src/a.ts', 'src/gone.ts']]]);
	});

	test('it opens with the press that is for it, at its line; beside, with Shift too', async () => {
		const { at, open, over } = await start('src/a.ts:3');
		const [link] = await at(1);

		link!.activate(press({}), '');
		expect(open).not.toHaveBeenCalled();
		link!.activate(press({ ctrlKey: true, shiftKey: true }), '');
		expect(open).toHaveBeenCalledWith(
			{ isDir: false, line: 3, path: '/app/src/a.ts' },
			true,
		);
		link!.hover!(press({}), '');
		link!.leave!(press({}), '');
		expect(over.mock.calls).toEqual([[expect.anything()], []]);
	});

	test('one that goes on in the next row is one, after letters of two cells', async () => {
		const { at } = await start('漢字 src/deep/file.ts:3', 12);

		for (const row of [1, 2])
			expect((await at(row)).map(({ range }) => range)).toEqual([
				{ end: { x: 11, y: 2 }, start: { x: 6, y: 1 } },
			]);
	});
});
